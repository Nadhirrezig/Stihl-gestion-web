import { tx, query, type Db } from "../db/pool.js";
import { Errors } from "../domain/errors.js";
import type { PurchaseStatus } from "../domain/model.js";
import { Normalizer } from "../domain/normalizer.js";
import { type Actor, grants } from "../domain/permissions.js";
import { type CodePair, Validators } from "../domain/validators.js";
import { requireActor } from "./actors.js";
import { ensureBarcodeFree, findByCode } from "./articles.js";
import { ensureNoActiveInventory, postMovement, requireSerialNotArticleCode, serialIntoStock } from "./ledger.js";
import { iso } from "./mappers.js";

/**
 * Entrées en stock par « N° Facture achat ».
 * 1. un administrateur ou un responsable crée le document avec son seul numéro ;
 * 2. l'utilisateur l'ouvre sur la tablette et scanne : 1er scan = nouvelle ligne, même code encore = +1 ;
 * 3. il l'envoie : le document n'est plus modifiable ;
 * 4. l'administrateur confirme (seul moment où le stock change) ou renvoie le document à corriger.
 * Chaque scan est enregistré aussitôt sur le serveur : plusieurs tablettes peuvent compter le même document.
 */

const documentSelect = `
  d.*, cu.display_name AS created_by_name, su.display_name AS submitted_by_name, ru.display_name AS returned_by_name,
  pu.display_name AS posted_by_name, xu.display_name AS cancelled_by_name,
  (SELECT count(*)::int FROM purchase_lines l WHERE l.document_id = d.id) AS line_count,
  (SELECT COALESCE(sum(l.quantity), 0)::int FROM purchase_lines l WHERE l.document_id = d.id) AS total_quantity
  FROM purchase_documents d
  JOIN users cu ON cu.id = d.created_by_user_id
  LEFT JOIN users su ON su.id = d.submitted_by_user_id
  LEFT JOIN users ru ON ru.id = d.returned_by_user_id
  LEFT JOIN users pu ON pu.id = d.posted_by_user_id
  LEFT JOIN users xu ON xu.id = d.cancelled_by_user_id`;

const toDocument = (r: any) => ({
  id: r.id as number,
  number: r.number as string,
  status: r.status as PurchaseStatus,
  lineCount: r.line_count as number,
  totalQuantity: r.total_quantity as number,
  createdAt: iso(r.created_at),
  createdByName: r.created_by_name as string,
  submittedAt: iso(r.submitted_at),
  submittedByName: (r.submitted_by_name ?? null) as string | null,
  returnedAt: iso(r.returned_at),
  returnedByName: (r.returned_by_name ?? null) as string | null,
  returnNote: r.return_note as string | null,
  postedAt: iso(r.posted_at),
  postedByName: (r.posted_by_name ?? null) as string | null,
  cancelledAt: iso(r.cancelled_at),
  cancelledByName: (r.cancelled_by_name ?? null) as string | null,
});

const lineSelect = `
  l.*, a.reference, a.product_ref, a.designation, a.track_serials, a.current_quantity, u.display_name AS updated_by_name,
  (SELECT COALESCE(json_agg(json_build_object('id', s.id, 'value', s.raw_value) ORDER BY s.id), '[]')
     FROM purchase_line_serials s WHERE s.line_id = l.id) AS serials
  FROM purchase_lines l
  JOIN articles a ON a.id = l.article_id
  JOIN users u ON u.id = l.updated_by_user_id`;

const toLine = (r: any) => ({
  id: r.id as number,
  articleId: r.article_id as number,
  reference: r.reference as string,
  productRef: (r.product_ref ?? null) as string | null,
  designation: r.designation as string,
  trackSerials: r.track_serials as boolean,
  quantity: r.quantity as number,
  currentQuantity: r.current_quantity as number,
  serials: r.serials as { id: number; value: string }[],
  updatedAt: iso(r.updated_at),
  updatedByName: r.updated_by_name as string,
});
export type PurchaseLine = ReturnType<typeof toLine>;

export async function listDocuments(status?: PurchaseStatus) {
  const rows = await query(
    `SELECT ${documentSelect} ${status ? "WHERE d.status = $1" : ""} ORDER BY d.created_at DESC, d.id DESC LIMIT 1000`,
    status ? [status] : [],
  );
  return rows.map(toDocument);
}

/** Le document et ses lignes, la dernière ligne touchée en premier. */
export async function getDocument(id: number) {
  const row = (await query(`SELECT ${documentSelect} WHERE d.id = $1`, [id]))[0];
  if (!row) throw Errors.notFound("Facture achat");
  const lines = await query(`SELECT ${lineSelect} WHERE l.document_id = $1 ORDER BY l.updated_at DESC, l.id DESC`, [id]);
  return { ...toDocument(row), lines: lines.map(toLine) };
}

export async function createDocument(actorId: number, rawNumber: string) {
  return tx(async (db) => {
    const actor = await requireActor(db, actorId, "PURCHASE_CREATE");
    const number = Validators.purchaseNumber(rawNumber);
    const existing = (await db.query(
      "SELECT number, created_at FROM purchase_documents WHERE normalized_number = $1 AND status <> 'CANCELLED'",
      [number.normalized],
    )).rows[0];
    if (existing) throw Errors.invalidState(`La facture achat ${existing.number} existe déjà.`);
    const { rows } = await db.query(
      "INSERT INTO purchase_documents(number, normalized_number, created_by_user_id) VALUES ($1, $2, $3) RETURNING id",
      [number.raw, number.normalized, actor.id],
    );
    return rows[0].id as number;
  });
}

async function requireDocument(db: Db, id: number, status: PurchaseStatus) {
  const document = (await db.query("SELECT * FROM purchase_documents WHERE id = $1 FOR UPDATE", [id])).rows[0];
  if (!document) throw Errors.notFound("Facture achat");
  if (document.status !== status) {
    const messages: Record<PurchaseStatus, string> = {
      COUNTING: "Cette facture achat est encore en cours de comptage.",
      SUBMITTED: "Cette facture achat est déjà envoyée : l'administrateur doit la confirmer ou la renvoyer.",
      POSTED: "Cette facture achat est déjà confirmée : elle n'est plus modifiable.",
      CANCELLED: "Cette facture achat est annulée.",
    };
    throw Errors.invalidState(messages[document.status as PurchaseStatus]);
  }
  return document;
}

// ---------------------------------------------------------------- Comptage (tablette)

export type PurchaseScanResult =
  | "ADDED"
  /** Article suivi par n° de série : il faut maintenant scanner le n° de la pièce. */
  | "SERIAL_NEEDED"
  | "DUPLICATE_SERIAL"
  | "ARCHIVED_ARTICLE"
  | "UNKNOWN_CODE";

export type PurchaseScanOutcome = {
  result: PurchaseScanResult;
  message: string;
  article: { id: number; reference: string; productRef: string | null; designation: string; trackSerials: boolean } | null;
  line: PurchaseLine | null;
  /** Le code scanné vient d'être enregistré comme code-barres de l'article. */
  barcodeSaved: boolean;
};

type Scan = { eventUuid: string; deviceId?: string | null };

async function outcome(db: Db, documentId: number, result: PurchaseScanResult, article: any, message?: string, barcodeSaved = false): Promise<PurchaseScanOutcome> {
  const row = article
    ? (await db.query(`SELECT ${lineSelect} WHERE l.document_id = $1 AND l.article_id = $2`, [documentId, article.id])).rows[0]
    : null;
  const line = row ? toLine(row) : null;
  const messages: Record<PurchaseScanResult, string> = {
    ADDED: `${article?.designation} : ${line?.quantity}`,
    SERIAL_NEEDED: `${article?.designation} : scannez maintenant le n° de série.`,
    DUPLICATE_SERIAL: "Ce n° de série est déjà compté.",
    ARCHIVED_ARTICLE: `${article?.designation} est archivé : non compté.`,
    UNKNOWN_CODE: "Code inconnu : choisissez l'article.",
  };
  return {
    result,
    message: message ?? messages[result],
    article: article && {
      id: article.id,
      reference: article.reference,
      productRef: article.product_ref ?? null,
      designation: article.designation,
      trackSerials: article.track_serials,
    },
    line,
    barcodeSaved,
  };
}

/** Ajoute une pièce à la ligne de l'article (créée au premier scan). */
async function addPiece(db: Db, documentId: number, actor: Actor, article: any, scan: Scan, serial?: CodePair) {
  const line = (await db.query(
    `INSERT INTO purchase_lines(document_id, article_id, quantity, updated_by_user_id) VALUES ($1, $2, 1, $3)
     ON CONFLICT (document_id, article_id) DO UPDATE
       SET quantity = purchase_lines.quantity + 1, updated_at = now(), updated_by_user_id = EXCLUDED.updated_by_user_id
     RETURNING id, quantity`,
    [documentId, article.id, actor.id],
  )).rows[0];
  Validators.positiveQuantity(line.quantity);
  if (serial) {
    await db.query("INSERT INTO purchase_line_serials(line_id, raw_value, normalized_value) VALUES ($1, $2, $3)", [line.id, serial.raw, serial.normalized]);
  }
  await db.query(
    "INSERT INTO purchase_scans(event_uuid, document_id, article_id, actor_user_id, device_id) VALUES ($1, $2, $3, $4, $5)",
    [scan.eventUuid, documentId, article.id, actor.id, scan.deviceId ?? null],
  );
}

/** Scan déjà compté (renvoyé après une coupure) : même réponse, rien de plus n'est ajouté. */
async function replayed(db: Db, documentId: number, eventUuid: string) {
  const seen = (await db.query(
    "SELECT a.* FROM purchase_scans s JOIN articles a ON a.id = s.article_id WHERE s.event_uuid = $1 AND s.document_id = $2",
    [eventUuid, documentId],
  )).rows[0];
  return seen ? outcome(db, documentId, "ADDED", seen) : null;
}

/**
 * Scan d'un code :
 *   - code-barres, Ref° ou référence d'un article → +1 (ou « scannez le n° de série » si l'article est suivi ainsi) ;
 *   - sinon, si un article suivi par n° de série est en cours ([serialForArticleId]) → c'est le n° de la pièce ;
 *   - sinon code inconnu : la tablette propose de choisir l'article (voir [addArticle]).
 */
export async function scan(actorId: number, documentId: number, input: Scan & { code: string; serialForArticleId?: number | null }) {
  return tx(async (db) => {
    const actor = await requireActor(db, actorId, "STOCK_MOVEMENT");
    const seen = await replayed(db, documentId, input.eventUuid);
    if (seen) return seen;
    await requireDocument(db, documentId, "COUNTING");
    const { raw, normalized } = Validators.barcode(input.code);
    const article = await findByCode(db, normalized);
    if (article) {
      if (!article.is_active) return outcome(db, documentId, "ARCHIVED_ARTICLE", article);
      if (article.track_serials) return outcome(db, documentId, "SERIAL_NEEDED", article);
      await addPiece(db, documentId, actor, article, input);
      return outcome(db, documentId, "ADDED", article);
    }
    const current = input.serialForArticleId
      ? (await db.query("SELECT * FROM articles WHERE id = $1 AND is_active AND track_serials", [input.serialForArticleId])).rows[0]
      : null;
    if (!current) return outcome(db, documentId, "UNKNOWN_CODE", null);
    const duplicate = (await db.query(
      `SELECT d.id, d.number FROM purchase_line_serials s
         JOIN purchase_lines l ON l.id = s.line_id JOIN purchase_documents d ON d.id = l.document_id
        WHERE l.article_id = $1 AND s.normalized_value = $2 AND d.status IN ('COUNTING', 'SUBMITTED') LIMIT 1`,
      [current.id, normalized],
    )).rows[0];
    if (duplicate) {
      const where = duplicate.id === documentId ? "" : ` dans la facture achat ${duplicate.number}`;
      return outcome(db, documentId, "DUPLICATE_SERIAL", current, `Le n° de série ${raw} est déjà compté${where}.`);
    }
    const inStock = (await db.query(
      "SELECT 1 FROM serial_numbers WHERE article_id = $1 AND normalized_value = $2 AND status = 'IN_STOCK'",
      [current.id, normalized],
    )).rows[0];
    if (inStock) return outcome(db, documentId, "DUPLICATE_SERIAL", current, `Le n° de série ${raw} est déjà en stock.`);
    await requireSerialNotArticleCode(db, raw, normalized);
    await addPiece(db, documentId, actor, current, input, { raw, normalized });
    return outcome(db, documentId, "ADDED", current);
  });
}

/**
 * Article choisi à la main après un code inconnu : le code devient son code-barres (reconnu au prochain scan)
 * et la pièce est comptée. Si l'article a déjà un autre code-barres, la pièce est comptée sans garder le code.
 */
export async function addArticle(actorId: number, documentId: number, input: Scan & { articleId: number; code?: string | null }) {
  return tx(async (db) => {
    const actor = await requireActor(db, actorId, "STOCK_MOVEMENT");
    const seen = await replayed(db, documentId, input.eventUuid);
    if (seen) return seen;
    await requireDocument(db, documentId, "COUNTING");
    const article = (await db.query("SELECT * FROM articles WHERE id = $1 FOR UPDATE", [input.articleId])).rows[0];
    if (!article) throw Errors.notFound("Article");
    if (!article.is_active) return outcome(db, documentId, "ARCHIVED_ARTICLE", article);

    let note = "";
    let barcodeSaved = false;
    if (input.code?.trim()) {
      const code = Validators.barcode(input.code);
      const own = (await db.query("SELECT raw_value, normalized_value FROM barcodes WHERE article_id = $1", [article.id])).rows[0];
      if (!own) {
        await ensureBarcodeFree(db, code.raw, code.normalized);
        await db.query("INSERT INTO barcodes(article_id, raw_value, normalized_value) VALUES ($1, $2, $3)", [article.id, code.raw, code.normalized]);
        barcodeSaved = true;
        note = "\nCode enregistré sur l'article.";
      } else if (own.normalized_value !== code.normalized) {
        note = `\nCet article a déjà le code-barres ${own.raw_value} : le code scanné n'est pas enregistré.`;
      }
    }
    if (article.track_serials) {
      return outcome(db, documentId, "SERIAL_NEEDED", article, `${article.designation} : scannez maintenant le n° de série.${note}`, barcodeSaved);
    }
    await addPiece(db, documentId, actor, article, input);
    const added = await outcome(db, documentId, "ADDED", article, undefined, barcodeSaved);
    return { ...added, message: added.message + note };
  });
}

/** Quantité corrigée à la main. */
export async function setQuantity(actorId: number, documentId: number, articleId: number, rawQuantity: number) {
  await tx(async (db) => {
    const actor = await requireActor(db, actorId, "STOCK_MOVEMENT");
    await requireDocument(db, documentId, "COUNTING");
    const line = await requireLine(db, documentId, articleId);
    if (line.track_serials) throw Errors.validation("Cet article est suivi par n° de série : scannez ou retirez les n° de série.");
    await db.query("UPDATE purchase_lines SET quantity = $2, updated_at = now(), updated_by_user_id = $3 WHERE id = $1", [
      line.id,
      Validators.positiveQuantity(rawQuantity),
      actor.id,
    ]);
  });
}

export async function removeLine(actorId: number, documentId: number, articleId: number) {
  await tx(async (db) => {
    await requireActor(db, actorId, "STOCK_MOVEMENT");
    await requireDocument(db, documentId, "COUNTING");
    await db.query("DELETE FROM purchase_lines WHERE document_id = $1 AND article_id = $2", [documentId, articleId]);
  });
}

/** Retire un n° de série scanné par erreur ; la ligne disparaît avec son dernier n°. */
export async function removeSerial(actorId: number, documentId: number, articleId: number, serialId: number) {
  await tx(async (db) => {
    const actor = await requireActor(db, actorId, "STOCK_MOVEMENT");
    await requireDocument(db, documentId, "COUNTING");
    const line = await requireLine(db, documentId, articleId);
    const { rowCount } = await db.query("DELETE FROM purchase_line_serials WHERE id = $1 AND line_id = $2", [serialId, line.id]);
    if (!rowCount) return;
    if (line.quantity === 1) await db.query("DELETE FROM purchase_lines WHERE id = $1", [line.id]);
    else await db.query("UPDATE purchase_lines SET quantity = quantity - 1, updated_at = now(), updated_by_user_id = $2 WHERE id = $1", [line.id, actor.id]);
  });
}

async function requireLine(db: Db, documentId: number, articleId: number) {
  const line = (await db.query(
    "SELECT l.*, a.track_serials FROM purchase_lines l JOIN articles a ON a.id = l.article_id WHERE l.document_id = $1 AND l.article_id = $2",
    [documentId, articleId],
  )).rows[0];
  if (!line) throw Errors.notFound("Ligne");
  return line;
}

/** Comptage terminé : le document part chez l'administrateur. */
export async function submit(actorId: number, documentId: number) {
  await tx(async (db) => {
    const actor = await requireActor(db, actorId, "STOCK_MOVEMENT");
    await requireDocument(db, documentId, "COUNTING");
    if (!(await db.query("SELECT 1 FROM purchase_lines WHERE document_id = $1 LIMIT 1", [documentId])).rows[0]) {
      throw Errors.validation("Scannez au moins un article avant d'envoyer.");
    }
    await db.query("UPDATE purchase_documents SET status = 'SUBMITTED', submitted_at = now(), submitted_by_user_id = $2 WHERE id = $1", [documentId, actor.id]);
  });
}

// ---------------------------------------------------------------- Vérification (site web)

/** Renvoie le document à l'utilisateur, avec ce qu'il faut corriger. Les lignes sont gardées. */
export async function sendBack(actorId: number, documentId: number, note: string | null | undefined) {
  await tx(async (db) => {
    const actor = await requireActor(db, actorId, "PURCHASE_CONFIRM");
    await requireDocument(db, documentId, "SUBMITTED");
    const text = Validators.optionalText(note);
    if (!text) throw Errors.validation("Écrivez ce qu'il faut corriger.");
    await db.query(
      "UPDATE purchase_documents SET status = 'COUNTING', returned_at = now(), returned_by_user_id = $2, return_note = $3 WHERE id = $1",
      [documentId, actor.id, text],
    );
  });
}

/**
 * Confirmation : ajoute toutes les lignes au stock en une seule transaction. Rejouable sans effet.
 * [submittedAt] : envoi que l'administrateur a sous les yeux ; refusé si le document a été corrigé et renvoyé depuis.
 */
export async function confirm(actorId: number, documentId: number, submittedAt: string) {
  return tx(async (db) => {
    const actor = await requireActor(db, actorId, "PURCHASE_CONFIRM");
    const current = (await db.query("SELECT status FROM purchase_documents WHERE id = $1", [documentId])).rows[0];
    if (current?.status === "POSTED") return { alreadyPosted: true };
    const document = await requireDocument(db, documentId, "SUBMITTED");
    if (iso(document.submitted_at) !== new Date(submittedAt).toISOString()) {
      throw Errors.invalidState("Le comptage a changé depuis l'ouverture de cette page : vérifiez-le à nouveau.");
    }
    await ensureNoActiveInventory(db);
    const lines = (await db.query(
      `SELECT l.*, a.designation, a.is_active, a.track_serials FROM purchase_lines l JOIN articles a ON a.id = l.article_id
        WHERE l.document_id = $1 ORDER BY l.id`,
      [documentId],
    )).rows;
    for (const line of lines) {
      if (!line.is_active) throw Errors.invalidState(`« ${line.designation} » est archivé : remettez-le dans la liste, puis confirmez.`);
      const enter = (quantity: number, key: string, serialNumberId?: number) =>
        postMovement(db, {
          articleId: line.article_id,
          type: "STOCK_IN",
          quantity,
          delta: quantity,
          actorId: actor.id,
          reason: "Facture achat",
          referenceDocument: document.number,
          serialNumberId,
          purchaseDocumentId: documentId,
          idempotencyKey: `FA-${documentId}-${key}`,
        });
      if (!line.track_serials) {
        await enter(line.quantity, `A${line.article_id}`);
        continue;
      }
      const serials = (await db.query("SELECT * FROM purchase_line_serials WHERE line_id = $1 ORDER BY id", [line.id])).rows;
      if (serials.length !== line.quantity) throw Errors.integrity(`« ${line.designation} » : ${line.quantity} pièces mais ${serials.length} n° de série.`);
      for (const s of serials) {
        const serialId = await serialIntoStock(db, line.article_id, { raw: s.raw_value, normalized: s.normalized_value });
        await enter(1, `S${serialId}`, serialId);
      }
    }
    await db.query("UPDATE purchase_documents SET status = 'POSTED', posted_at = now(), posted_by_user_id = $2 WHERE id = $1", [documentId, actor.id]);
    return { alreadyPosted: false };
  });
}

/** Document créé par erreur : annulé tant qu'il n'est pas confirmé. Le stock ne change pas, le numéro est libéré. */
export async function cancel(actorId: number, documentId: number) {
  await tx(async (db) => {
    const actor = await requireActor(db, actorId, "PURCHASE_CREATE");
    const document = (await db.query("SELECT status FROM purchase_documents WHERE id = $1 FOR UPDATE", [documentId])).rows[0];
    // Déjà envoyé : c'est à la personne qui confirme de décider.
    if (document?.status === "SUBMITTED" && grants(actor.role, "PURCHASE_CONFIRM")) {
      await requireDocument(db, documentId, "SUBMITTED");
    } else {
      await requireDocument(db, documentId, "COUNTING");
    }
    await db.query("UPDATE purchase_documents SET status = 'CANCELLED', cancelled_at = now(), cancelled_by_user_id = $2 WHERE id = $1", [documentId, actor.id]);
  });
}
