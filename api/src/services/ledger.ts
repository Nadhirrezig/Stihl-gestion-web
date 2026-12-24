import { tx, query, STOCK_LOCK, type Db } from "../db/pool.js";
import { Errors } from "../domain/errors.js";
import { MANUAL_TYPES, MovementTypes, type MovementType } from "../domain/model.js";
import { Validators, type CodePair } from "../domain/validators.js";
import { requireActor } from "./actors.js";
import { movementSelect, toMovement } from "./mappers.js";

/**
 * Registre transactionnel des mouvements (repris de StockLedger.kt) : SEUL point d'écriture du solde.
 *
 * Chaque mouvement et la mise à jour du solde sont écrits dans la même transaction PostgreSQL ;
 * le registre est la source de vérité, il n'est jamais modifié ni supprimé (contrepassation à la place).
 *
 * Plusieurs utilisateurs écrivent en même temps : la ligne de l'article est verrouillée (FOR UPDATE)
 * pendant le calcul du nouveau solde, et un verrou partagé empêche d'ouvrir un inventaire pendant
 * qu'un mouvement est en cours d'écriture.
 */

export type MovementRequest = {
  articleId: number;
  type: MovementType;
  /** Article compté par quantité. */
  quantity?: number | null;
  /** Article suivi par n° de série : un n° par pièce. */
  serialNumbers?: string[];
  reason?: string | null;
  referenceDocument?: string | null;
  /** UUID choisi par le client : rejouer la même demande ne crée rien de plus. */
  idempotencyKey: string;
  /** Écriture faite hors ligne sur la tablette (synchronisation). */
  deviceId?: string | null;
  clientCreatedAt?: string | null;
};

export type MovementResult = { movementIds: number[]; balanceBefore: number; balanceAfter: number; warnings: string[]; replayed: boolean };

type PostInput = {
  articleId: number;
  type: MovementType;
  quantity: number;
  delta: number;
  actorId: number;
  reason: string | null;
  referenceDocument: string | null;
  serialNumberId?: number | null;
  inventorySessionId?: number | null;
  purchaseDocumentId?: number | null;
  reversalOf?: number | null;
  idempotencyKey: string | null;
  deviceId?: string | null;
  clientCreatedAt?: string | null;
};

/** Écriture bas niveau d'un mouvement + nouveau solde (dans la transaction de l'appelant). */
export async function postMovement(db: Db, input: PostInput) {
  const art = (await db.query("SELECT current_quantity FROM articles WHERE id = $1 FOR UPDATE", [input.articleId])).rows[0];
  if (!art) throw Errors.notFound("Article");
  const before: number = art.current_quantity;
  const after = before + input.delta;
  if (after < 0) throw Errors.insufficientStock(before, -input.delta);
  const { rows } = await db.query(
    `INSERT INTO stock_movements(article_id, movement_type, quantity, quantity_delta, balance_before, balance_after, reason,
        reference_document, serial_number_id, inventory_session_id, reversal_of_movement_id, idempotency_key, actor_user_id,
        device_id, client_created_at, purchase_document_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id, created_at`,
    [
      input.articleId, input.type, input.quantity, input.delta, before, after, input.reason, input.referenceDocument,
      input.serialNumberId ?? null, input.inventorySessionId ?? null, input.reversalOf ?? null, input.idempotencyKey,
      input.actorId, input.deviceId ?? null, input.clientCreatedAt ?? null, input.purchaseDocumentId ?? null,
    ],
  );
  await db.query("UPDATE articles SET current_quantity = $2, last_stock_movement_at = $3 WHERE id = $1", [
    input.articleId,
    after,
    rows[0].created_at,
  ]);
  return { id: rows[0].id as number, balanceBefore: before, balanceAfter: after };
}

/** Verrou partagé « mouvement en cours » puis refus si un inventaire est ouvert. */
export async function ensureNoActiveInventory(db: Db) {
  await db.query("SELECT pg_advisory_xact_lock_shared($1)", [STOCK_LOCK]);
  const { rows } = await db.query("SELECT id FROM inventory_sessions WHERE status IN ('IN_PROGRESS', 'REVIEW') LIMIT 1");
  if (rows[0]) throw Errors.inventoryInProgress();
}

/**
 * Refuse un « n° de série » qui est en réalité le code-barres ou la référence d'un article
 * (ex. code-barres scanné par erreur à l'étape des n° de série).
 */
export async function requireSerialNotArticleCode(db: Db, raw: string, normalized: string) {
  const barcode = (await db.query(
    "SELECT a.reference FROM barcodes b JOIN articles a ON a.id = b.article_id WHERE b.normalized_value = $1",
    [normalized],
  )).rows[0];
  if (barcode) throw Errors.validation(`« ${raw} » est le code-barres de l'article ${barcode.reference} : ce n'est pas un n° de série.`);
  const article = (await db.query("SELECT reference FROM articles WHERE upper(reference) = $1", [normalized])).rows[0];
  if (article) throw Errors.validation(`« ${raw} » est la référence de l'article ${article.reference} : ce n'est pas un n° de série.`);
}

const isUniqueViolation = (e: any, constraint: string) => e?.code === "23505" && String(e?.constraint ?? "").includes(constraint);

async function findReplay(db: Pick<Db, "query">, key: string) {
  const { rows } = await db.query(
    `SELECT id, balance_before, balance_after FROM stock_movements
      WHERE idempotency_key = $1 OR idempotency_key LIKE $2 ESCAPE '\\' ORDER BY id`,
    [key, key.replace(/[\\%_]/g, (c) => `\\${c}`) + ":%"],
  );
  return rows;
}

/**
 * Entrée d'une pièce avec son n° de série : nouveau n°, ou n° déjà connu qui revient en stock.
 * Refuse un n° déjà en stock pour cet article. Ne touche pas au solde.
 */
export async function serialIntoStock(db: Db, articleId: number, { raw, normalized }: CodePair, warnings: string[] = []): Promise<number> {
  const existing = (await db.query(
    "SELECT * FROM serial_numbers WHERE article_id = $1 AND normalized_value = $2 FOR UPDATE",
    [articleId, normalized],
  )).rows[0];
  if (existing) {
    if (existing.status === "IN_STOCK") throw Errors.duplicateSerial(`Le n° de série ${raw} est déjà en stock pour cet article.`);
    await db.query("UPDATE serial_numbers SET status = 'IN_STOCK', updated_at = now() WHERE id = $1", [existing.id]);
    return existing.id;
  }
  await requireSerialNotArticleCode(db, raw, normalized);
  const elsewhere = (await db.query(
    "SELECT a.reference FROM serial_numbers s JOIN articles a ON a.id = s.article_id WHERE s.normalized_value = $1 AND s.article_id <> $2",
    [normalized, articleId],
  )).rows;
  if (elsewhere.length) warnings.push(`Attention : le n° ${raw} existe aussi sur ${elsewhere.map((r) => r.reference).join(", ")}.`);
  return (await db.query(
    "INSERT INTO serial_numbers(article_id, raw_value, normalized_value, status) VALUES ($1,$2,$3,'IN_STOCK') RETURNING id",
    [articleId, raw, normalized],
  )).rows[0].id;
}

/**
 * Entrée, sortie ou retour saisi par un utilisateur. Article compté par quantité : un seul mouvement ;
 * article suivi par n° de série : un mouvement par n°. Atomique et idempotent.
 */
export async function recordMovement(actorId: number, request: MovementRequest): Promise<MovementResult> {
  try {
    return await tx((db) => recordIn(db, actorId, request));
  } catch (error) {
    // Deux envois simultanés de la même demande : le second devient un simple rejeu.
    if (isUniqueViolation(error, "idempotency_key")) return tx((db) => recordIn(db, actorId, request));
    throw error;
  }
}

export async function recordIn(db: Db, actorId: number, request: MovementRequest): Promise<MovementResult> {
  if (!request.idempotencyKey) throw Errors.validation("Clé d'idempotence manquante.");
  const replay = await findReplay(db, request.idempotencyKey);
  if (replay.length) {
    return {
      movementIds: replay.map((r) => r.id),
      balanceBefore: replay[0].balance_before,
      balanceAfter: replay[replay.length - 1].balance_after,
      warnings: [],
      replayed: true,
    };
  }
  const actor = await requireActor(db, actorId, request.type === "STOCK_IN" ? "DIRECT_STOCK_IN" : "STOCK_MOVEMENT");
  if (!MANUAL_TYPES.includes(request.type)) throw Errors.validation("Ce type de mouvement ne peut pas être saisi manuellement.");
  await ensureNoActiveInventory(db);
  const article = (await db.query("SELECT * FROM articles WHERE id = $1", [request.articleId])).rows[0];
  if (!article) throw Errors.notFound("Article");
  if (!article.is_active) throw Errors.invalidState("Cet article est archivé : réactivez-le avant tout mouvement.");
  const reason = request.type === "STOCK_IN" ? Validators.optionalText(request.reason) : Validators.requiredReason(request.reason);
  const document = Validators.optionalText(request.referenceDocument);

  if (!article.track_serials) {
    if (request.serialNumbers?.length) {
      throw Errors.validation("Cet article se compte par quantité, sans n° de série. Si la tablette demande des n° de série, mettez l'application à jour.");
    }
    const quantity = Validators.positiveQuantity(request.quantity);
    const posted = await postMovement(db, {
      articleId: article.id,
      type: request.type,
      quantity,
      delta: MovementTypes[request.type].direction * quantity,
      actorId: actor.id,
      reason,
      referenceDocument: document,
      idempotencyKey: request.idempotencyKey,
      deviceId: request.deviceId,
      clientCreatedAt: request.clientCreatedAt,
    });
    return { movementIds: [posted.id], balanceBefore: posted.balanceBefore, balanceAfter: posted.balanceAfter, warnings: [], replayed: false };
  }

  const values = Validators.serialList(request.serialNumbers ?? []);
  if (!values.length) throw Errors.validation("Saisissez ou scannez au moins un numéro de série.");
  const warnings: string[] = [];
  const created: { id: number; balanceBefore: number; balanceAfter: number }[] = [];

  for (const [index, { raw, normalized }] of values.entries()) {
    const existing = (await db.query(
      "SELECT * FROM serial_numbers WHERE article_id = $1 AND normalized_value = $2 FOR UPDATE",
      [article.id, normalized],
    )).rows[0];
    let serialId: number;
    const moveTo = async (status: string) => {
      await db.query("UPDATE serial_numbers SET status = $2, updated_at = now() WHERE id = $1", [existing.id, status]);
      return existing.id as number;
    };
    switch (request.type) {
      case "STOCK_IN":
        serialId = await serialIntoStock(db, article.id, { raw, normalized }, warnings);
        break;
      case "RETURN_IN":
        if (!existing) throw Errors.serialState(`N° de série ${raw} inconnu pour cet article : utilisez une entrée.`);
        if (existing.status !== "OUT_OF_STOCK") throw Errors.serialState(`Le n° de série ${raw} n'est pas sorti du stock : retour impossible.`);
        serialId = await moveTo("IN_STOCK");
        break;
      case "STOCK_OUT":
        if (!existing) throw Errors.serialState(`N° de série ${raw} inconnu pour cet article.`);
        if (existing.status !== "IN_STOCK") throw Errors.serialState(`Le n° de série ${raw} n'est pas en stock.`);
        serialId = await moveTo("OUT_OF_STOCK");
        break;
      default:
        throw Errors.validation("Type de mouvement non pris en charge.");
    }
    created.push(
      await postMovement(db, {
        articleId: article.id,
        type: request.type,
        quantity: 1,
        delta: MovementTypes[request.type].direction,
        actorId: actor.id,
        reason,
        referenceDocument: document,
        serialNumberId: serialId,
        idempotencyKey: `${request.idempotencyKey}:${index}`,
        deviceId: request.deviceId,
        clientCreatedAt: request.clientCreatedAt,
      }),
    );
  }
  return {
    movementIds: created.map((c) => c.id),
    balanceBefore: created[0].balanceBefore,
    balanceAfter: created[created.length - 1].balanceAfter,
    warnings,
    replayed: false,
  };
}

/** Contrepassation d'un mouvement erroné : mouvement inverse lié à l'original. */
export async function reverseMovement(actorId: number, movementId: number, reason: string | null | undefined, idempotencyKey: string) {
  return tx(async (db) => {
    if (!idempotencyKey) throw Errors.validation("Clé d'idempotence manquante.");
    const replay = (await db.query("SELECT id FROM stock_movements WHERE idempotency_key = $1", [idempotencyKey])).rows[0];
    if (replay) return replay.id as number;
    const actor = await requireActor(db, actorId, "REVERSE_MOVEMENT");
    await ensureNoActiveInventory(db);
    const original = (await db.query("SELECT * FROM stock_movements WHERE id = $1", [movementId])).rows[0];
    if (!original) throw Errors.notFound("Mouvement");
    if (original.movement_type === "REVERSAL") {
      throw Errors.invalidState("Une contrepassation ne peut pas être contrepassée : enregistrez un nouveau mouvement.");
    }
    if ((await db.query("SELECT 1 FROM stock_movements WHERE reversal_of_movement_id = $1", [movementId])).rows[0]) {
      throw Errors.alreadyReversed();
    }
    const motif = Validators.requiredReason(reason);
    const article = (await db.query("SELECT track_serials FROM articles WHERE id = $1", [original.article_id])).rows[0];
    if (article.track_serials !== (original.serial_number_id != null)) {
      throw Errors.invalidState("Le suivi par n° de série de cet article a changé depuis ce mouvement : contrepassation impossible.");
    }
    if (original.serial_number_id) {
      const serial = (await db.query("SELECT * FROM serial_numbers WHERE id = $1 FOR UPDATE", [original.serial_number_id])).rows[0];
      if (!serial) throw Errors.notFound("Numéro de série");
      const expected = original.quantity_delta > 0 ? "IN_STOCK" : "OUT_OF_STOCK";
      if (serial.status !== expected) {
        throw Errors.serialState(`Le n° ${serial.raw_value} a changé d'état depuis ce mouvement : contrepassation impossible.`);
      }
      await db.query("UPDATE serial_numbers SET status = $2, updated_at = now() WHERE id = $1", [
        serial.id,
        original.quantity_delta > 0 ? "OUT_OF_STOCK" : "IN_STOCK",
      ]);
    }
    try {
      const posted = await postMovement(db, {
        articleId: original.article_id,
        type: "REVERSAL",
        quantity: original.quantity,
        delta: -original.quantity_delta,
        actorId: actor.id,
        reason: motif,
        referenceDocument: original.reference_document,
        serialNumberId: original.serial_number_id,
        reversalOf: original.id,
        idempotencyKey,
      });
      return posted.id;
    } catch (e) {
      if (isUniqueViolation(e, "reversal_of_movement_id")) throw Errors.alreadyReversed();
      throw e;
    }
  });
}

export type HistoryFilter = { articleId?: number; type?: MovementType; userId?: number; from?: string; to?: string; limit?: number };

export async function history(filter: HistoryFilter) {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace("?", `$${params.length}`));
  };
  if (filter.articleId) add("m.article_id = ?", filter.articleId);
  if (filter.type) add("m.movement_type = ?", filter.type);
  if (filter.userId) add("m.actor_user_id = ?", filter.userId);
  if (filter.from) add("m.created_at >= ?", filter.from);
  if (filter.to) add("m.created_at < ?", filter.to);
  params.push(Math.min(Math.max(filter.limit ?? 500, 1), 2000));
  const rows = await query(
    `SELECT ${movementSelect.replace("m.*,", "m.*, (SELECT r.id FROM stock_movements r WHERE r.reversal_of_movement_id = m.id) AS reversed_by,")}
      ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY m.created_at DESC, m.id DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map(toMovement);
}

/** Compare le solde matérialisé au total du registre et aux n° de série en stock. Ne corrige rien. */
export async function reconcile() {
  const rows = await query(`
    SELECT a.reference, a.current_quantity, a.track_serials,
           COALESCE((SELECT sum(quantity_delta) FROM stock_movements m WHERE m.article_id = a.id), 0)::int AS ledger_total,
           (SELECT count(*)::int FROM serial_numbers s WHERE s.article_id = a.id AND s.status = 'IN_STOCK') AS serials_in_stock
      FROM articles a ORDER BY a.reference`);
  const issues: { reference: string; message: string }[] = [];
  for (const r of rows) {
    if (r.current_quantity !== r.ledger_total) {
      issues.push({ reference: r.reference, message: `Solde ${r.current_quantity} ≠ total des mouvements ${r.ledger_total}` });
    }
    if (r.track_serials && r.current_quantity !== r.serials_in_stock) {
      issues.push({ reference: r.reference, message: `Solde ${r.current_quantity} ≠ ${r.serials_in_stock} n° de série en stock` });
    }
  }
  return issues;
}

