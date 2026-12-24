import { tx, query, type Db } from "../db/pool.js";
import { EAN13_SYMBOLOGY, internalEan13 } from "../domain/ean13.js";
import { Errors } from "../domain/errors.js";
import { articleReference } from "../domain/model.js";
import { escapeLike, Normalizer } from "../domain/normalizer.js";
import { Validators } from "../domain/validators.js";
import { requireActor } from "./actors.js";
import { requireActiveCategory } from "./categories.js";
import { ensureNoActiveInventory, postMovement, requireSerialNotArticleCode } from "./ledger.js";
import { articleSelect, toArticle, toSerial } from "./mappers.js";

/** Fiches articles (reprise de ArticleRepository.kt). */

export type ArticleFilter = { q?: string; includeArchived?: boolean; categoryId?: number; limit?: number };

/** Recherche par désignation, Ref°, référence, code-barres ou n° de série. */
export async function listArticles(filter: ArticleFilter) {
  const params: unknown[] = [];
  const where: string[] = [];
  if (!filter.includeArchived) where.push("a.is_active");
  if (filter.categoryId) {
    params.push(filter.categoryId);
    where.push(`a.category_id = $${params.length}`);
  }
  const text = (filter.q ?? "").trim();
  if (text) {
    params.push(`%${escapeLike(text)}%`);
    const p = `$${params.length}`;
    params.push(`%${escapeLike(Normalizer.code(text))}%`);
    const c = `$${params.length}`;
    where.push(`(a.designation ILIKE ${p} OR a.reference ILIKE ${p} OR a.product_ref ILIKE ${p} OR b.normalized_value LIKE ${c}
      OR EXISTS (SELECT 1 FROM serial_numbers s WHERE s.article_id = a.id AND s.normalized_value LIKE ${c}))`);
  }
  params.push(filter.limit ?? 1000);
  const rows = await query(
    `SELECT ${articleSelect} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY lower(a.designation), a.id LIMIT $${params.length}`,
    params,
  );
  return rows.map(toArticle);
}

export async function getArticle(id: number) {
  const row = (await query(`SELECT ${articleSelect} WHERE a.id = $1`, [id]))[0];
  if (!row) throw Errors.notFound("Article");
  const serials = await query("SELECT * FROM serial_numbers WHERE article_id = $1 ORDER BY status, normalized_value", [id]);
  return { ...toArticle(row), serials: serials.map(toSerial) };
}

/** Alertes calculées sur le stock officiel validé uniquement. */
export async function alerts() {
  const rows = await query(
    `SELECT ${articleSelect} WHERE a.is_active AND (a.current_quantity = 0 OR a.current_quantity <= a.minimum_quantity)
      ORDER BY a.current_quantity, lower(a.designation)`,
  );
  return rows.map(toArticle);
}

export async function metrics() {
  const r = (await query(`
    SELECT count(*)::int AS active_count,
           COALESCE(sum(current_quantity), 0)::int AS total_quantity,
           count(*) FILTER (WHERE current_quantity > 0 AND current_quantity <= minimum_quantity)::int AS low_count,
           count(*) FILTER (WHERE current_quantity = 0)::int AS out_count
      FROM articles WHERE is_active`))[0];
  return { activeArticles: r.active_count, totalQuantity: r.total_quantity, lowStockCount: r.low_count, outOfStockCount: r.out_count };
}

export type NewArticleInput = {
  designation: string;
  productRef?: string | null;
  categoryId?: number | null;
  minimumQuantity: number;
  barcode?: string | null;
  /** Suivi par n° de série (machines). Absent : oui seulement si des n° sont donnés (anciennes tablettes). */
  trackSerials?: boolean;
  /** Stock de départ d'un article compté par quantité. */
  quantity?: number;
  /** Stock de départ d'un article suivi par n° de série. */
  serialNumbers?: string[];
  imagePath?: string | null;
  /** Création hors ligne : UUID choisi par la tablette, rejouer la création ne crée pas de doublon. */
  clientUuid?: string | null;
  deviceId?: string | null;
  clientCreatedAt?: string | null;
};

async function ensureProductRefFree(db: Db, productRef: string, exceptId: number | null) {
  const owner = (await db.query("SELECT id, reference, designation FROM articles WHERE upper(product_ref) = upper($1)", [productRef])).rows[0];
  if (owner && owner.id !== exceptId) {
    throw Errors.validation(`La Ref° ${productRef} est déjà celle de l'article ${owner.designation} (${owner.reference}).`);
  }
}

export async function ensureBarcodeFree(db: Db, raw: string, normalized: string) {
  const owner = (await db.query(
    "SELECT a.reference FROM barcodes b JOIN articles a ON a.id = b.article_id WHERE b.normalized_value = $1",
    [normalized],
  )).rows[0];
  if (owner) throw Errors.invalidState(`Le code-barres ${raw} est déjà associé à l'article ${owner.reference}.`);
  const serial = (await db.query(
    "SELECT a.reference FROM serial_numbers s JOIN articles a ON a.id = s.article_id WHERE s.normalized_value = $1 LIMIT 1",
    [normalized],
  )).rows[0];
  if (serial) throw Errors.invalidState(`« ${raw} » est un n° de série de l'article ${serial.reference} : ce n'est pas un code-barres.`);
}

/**
 * Création atomique : article + code-barres (au plus un) + stock de départ (mouvement OPENING_BALANCE,
 * un par n° de série si l'article est suivi ainsi). La référence ART-000001 est attribuée ici, par le serveur uniquement.
 */
export async function createArticleIn(db: Db, actorId: number, input: NewArticleInput): Promise<{ id: number; reference: string; replayed: boolean }> {
  if (input.clientUuid) {
    const existing = (await db.query("SELECT id, reference FROM articles WHERE client_uuid = $1", [input.clientUuid])).rows[0];
    if (existing) return { id: existing.id, reference: existing.reference, replayed: true };
  }
  const actor = await requireActor(db, actorId, "MANAGE_ARTICLES");
  const designation = Validators.designation(input.designation);
  const minimum = Validators.nonNegativeQuantity(input.minimumQuantity ?? 0, "Le stock minimum");
  const productRef = Validators.productRef(input.productRef);
  if (productRef) await ensureProductRefFree(db, productRef, null);
  if (input.categoryId) await requireActiveCategory(db, input.categoryId);
  const barcode = input.barcode && input.barcode.trim() ? Validators.barcode(input.barcode) : null;
  if (barcode) await ensureBarcodeFree(db, barcode.raw, barcode.normalized);
  const serials = Validators.serialList(input.serialNumbers ?? []);
  for (const { raw, normalized } of serials) {
    if (barcode && normalized === barcode.normalized) {
      throw Errors.validation(`« ${raw} » est le code-barres de l'article : ce n'est pas un n° de série.`);
    }
    await requireSerialNotArticleCode(db, raw, normalized);
  }

  const trackSerials = input.trackSerials ?? serials.length > 0;
  if (!trackSerials && serials.length) throw Errors.validation("Cet article se compte par quantité : pas de n° de série.");
  if (trackSerials && input.quantity) throw Errors.validation("Cet article est suivi par n° de série : saisissez le n° de chaque pièce.");
  const opening = trackSerials ? serials.length : Validators.nonNegativeQuantity(input.quantity ?? 0, "Le stock de départ");
  // Un stock de départ est une entrée sans facture achat : même droit.
  if (opening > 0) await requireActor(db, actorId, "DIRECT_STOCK_IN");

  const seq = (await db.query("SELECT nextval('article_ref_seq')::int AS n")).rows[0].n;
  const reference = articleReference(seq);
  const { rows } = await db.query(
    `INSERT INTO articles(reference, product_ref, designation, category_id, initial_quantity, minimum_quantity, current_quantity, image_path,
                          client_uuid, device_id, track_serials)
     VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8,$9,$10) RETURNING id`,
    [reference, productRef, designation, input.categoryId ?? null, opening, minimum, input.imagePath ?? null, input.clientUuid ?? null, input.deviceId ?? null,
      trackSerials],
  );
  const articleId: number = rows[0].id;
  if (barcode) {
    await db.query("INSERT INTO barcodes(article_id, raw_value, normalized_value) VALUES ($1,$2,$3)", [articleId, barcode.raw, barcode.normalized]);
  }
  const open = (serialNumberId: number | null, quantity: number) =>
    postMovement(db, {
      articleId,
      type: "OPENING_BALANCE",
      quantity,
      delta: quantity,
      actorId: actor.id,
      reason: "Création de la fiche",
      referenceDocument: null,
      serialNumberId,
      idempotencyKey: serialNumberId ? `OPEN-${articleId}-S${serialNumberId}` : `OPEN-${articleId}`,
      deviceId: input.deviceId,
      clientCreatedAt: input.clientCreatedAt,
    });
  if (!trackSerials && opening > 0) await open(null, opening);
  for (const { raw, normalized } of serials) {
    const serialId = (await db.query(
      "INSERT INTO serial_numbers(article_id, raw_value, normalized_value, status) VALUES ($1,$2,$3,'IN_STOCK') RETURNING id",
      [articleId, raw, normalized],
    )).rows[0].id;
    await open(serialId, 1);
  }
  return { id: articleId, reference, replayed: false };
}

export const createArticle = (actorId: number, input: NewArticleInput) => tx((db) => createArticleIn(db, actorId, input));

/**
 * Passer un article de « par quantité » à « par n° de série » (ou l'inverse) : seulement sans stock, hors
 * inventaire et hors facture achat en cours, pour que quantité et n° de série restent toujours d'accord.
 */
async function ensureTrackingCanChange(db: Db, article: any) {
  if (article.current_quantity > 0) {
    throw Errors.invalidState(`Le suivi par n° de série se change seulement quand le stock est à 0 (il reste ${article.current_quantity}).`);
  }
  await ensureNoActiveInventory(db);
  const open = (await db.query(
    `SELECT d.number FROM purchase_lines l JOIN purchase_documents d ON d.id = l.document_id
      WHERE l.article_id = $1 AND d.status IN ('COUNTING', 'SUBMITTED') LIMIT 1`,
    [article.id],
  )).rows[0];
  if (open) throw Errors.invalidState(`Cet article est dans la facture achat ${open.number}, pas encore confirmée : terminez-la d'abord.`);
}

/** Informations descriptives uniquement : la quantité ne se modifie jamais ici. */
export async function updateArticle(
  actorId: number,
  id: number,
  input: { designation: string; productRef?: string | null; categoryId?: number | null; minimumQuantity: number; imagePath?: string | null; trackSerials?: boolean },
) {
  await tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_ARTICLES");
    const current = (await db.query("SELECT * FROM articles WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!current) throw Errors.notFound("Article");
    const designation = Validators.designation(input.designation);
    const minimum = Validators.nonNegativeQuantity(input.minimumQuantity, "Le stock minimum");
    const productRef = input.productRef === undefined ? current.product_ref : Validators.productRef(input.productRef);
    if (productRef && productRef !== current.product_ref) await ensureProductRefFree(db, productRef, id);
    const categoryId = input.categoryId ?? null;
    if (categoryId && categoryId !== current.category_id) await requireActiveCategory(db, categoryId);
    const imagePath = input.imagePath === undefined ? current.image_path : input.imagePath;
    const trackSerials = input.trackSerials ?? current.track_serials;
    if (trackSerials !== current.track_serials) await ensureTrackingCanChange(db, current);
    const changed = trackSerials !== current.track_serials || designation !== current.designation || productRef !== current.product_ref || categoryId !== current.category_id ||
      minimum !== current.minimum_quantity || imagePath !== current.image_path;
    if (changed) {
      await db.query(
        "UPDATE articles SET designation = $2, category_id = $3, minimum_quantity = $4, image_path = $5, product_ref = $6, track_serials = $7, updated_at = now() WHERE id = $1",
        [id, designation, categoryId, minimum, imagePath, productRef, trackSerials],
      );
    }
  });
}

/** Archivage (jamais de suppression). Refusé si l'article a encore du stock. */
export async function setArchived(actorId: number, id: number, archived: boolean) {
  await tx(async (db) => {
    await requireActor(db, actorId, "ARCHIVE_ARTICLES");
    const article = (await db.query("SELECT * FROM articles WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!article) throw Errors.notFound("Article");
    if (archived && article.current_quantity > 0) {
      throw Errors.invalidState(
        `Impossible d'archiver un article encore en stock (${article.current_quantity}). Enregistrez d'abord une sortie ou un ajustement.`,
      );
    }
    if (article.is_active === !archived) return;
    await db.query("UPDATE articles SET is_active = $2, updated_at = now() WHERE id = $1", [id, !archived]);
  });
}

/** Associe le code-barres de l'article : refusé s'il en a déjà un (un seul code par article). */
export async function addBarcode(actorId: number, articleId: number, raw: string) {
  return tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_ARTICLES");
    const article = (await db.query("SELECT id FROM articles WHERE id = $1 FOR UPDATE", [articleId])).rows[0];
    if (!article) throw Errors.notFound("Article");
    const existing = (await db.query("SELECT raw_value FROM barcodes WHERE article_id = $1", [articleId])).rows[0];
    if (existing) {
      throw Errors.invalidState(
        `Cet article a déjà un code-barres (${existing.raw_value}) : un seul code par article. Retirez-le avant d'en associer un autre.`,
      );
    }
    const code = Validators.barcode(raw);
    await ensureBarcodeFree(db, code.raw, code.normalized);
    const { rows } = await db.query("INSERT INTO barcodes(article_id, raw_value, normalized_value) VALUES ($1,$2,$3) RETURNING id", [
      articleId,
      code.raw,
      code.normalized,
    ]);
    return rows[0].id as number;
  });
}

/**
 * Remplace le code de l'article (ex. code créé ici, puis code du fabricant scanné sur la boîte). La ligne est
 * modifiée, pas supprimée : les scans d'inventaire qui y sont liés restent, avec leur valeur lue d'origine.
 */
export async function replaceBarcode(actorId: number, articleId: number, raw: string) {
  return tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_ARTICLES");
    const barcode = (await db.query("SELECT id, normalized_value FROM barcodes WHERE article_id = $1 FOR UPDATE", [articleId])).rows[0];
    if (!barcode) throw Errors.notFound("Code-barres");
    const code = Validators.barcode(raw);
    if (code.normalized !== barcode.normalized_value) {
      await ensureBarcodeFree(db, code.raw, code.normalized);
      await db.query("UPDATE barcodes SET raw_value = $2, normalized_value = $3, symbology = NULL WHERE id = $1", [
        barcode.id,
        code.raw,
        code.normalized,
      ]);
    }
    return barcode.id as number;
  });
}

export async function removeBarcode(actorId: number, barcodeId: number) {
  await tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_ARTICLES");
    const barcode = (await db.query("SELECT id FROM barcodes WHERE id = $1 FOR UPDATE", [barcodeId])).rows[0];
    if (!barcode) throw Errors.notFound("Code-barres");
    if ((await db.query("SELECT 1 FROM inventory_scan_events WHERE barcode_id = $1 LIMIT 1", [barcodeId])).rows[0]) {
      throw Errors.invalidState("Ce code a déjà servi lors d'un inventaire : il est conservé pour la traçabilité.");
    }
    await db.query("DELETE FROM barcodes WHERE id = $1", [barcodeId]);
  });
}

/**
 * Donne à l'article un code EAN-13 interne (préfixe 2). Le code dérive de l'identifiant serveur de l'article ;
 * s'il est pris, le préfixe suivant (21…29) est essayé.
 */
async function giveInternalBarcode(db: Db, article: { id: number; reference: string }) {
  let code: string | null = null;
  for (let prefix = 20; prefix <= 29 && !code; prefix++) {
    const candidate = internalEan13(prefix, article.id);
    const taken = (await db.query(
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM barcodes WHERE normalized_value = $1)
          OR EXISTS (SELECT 1 FROM serial_numbers WHERE normalized_value = $1)
          OR EXISTS (SELECT 1 FROM articles WHERE upper(reference) = $1)`,
      [candidate],
    )).rows[0];
    if (!taken) code = candidate;
  }
  if (!code) throw Errors.invalidState(`Aucun code-barres libre pour l'article ${article.reference} : attribuez-lui un code à la main.`);
  await db.query("INSERT INTO barcodes(article_id, raw_value, normalized_value, symbology) VALUES ($1,$2,$2,$3)", [article.id, code, EAN13_SYMBOLOGY]);
  return code;
}

/** Crée le code interne d'un seul article ; un code existant n'est jamais remplacé. */
export async function generateBarcode(actorId: number, articleId: number) {
  return tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_ARTICLES");
    const article = (await db.query("SELECT id, reference, is_active FROM articles WHERE id = $1 FOR UPDATE", [articleId])).rows[0];
    if (!article) throw Errors.notFound("Article");
    if (!article.is_active) throw Errors.invalidState("Cet article est archivé : remettez-le dans la liste avant de lui créer un code-barres.");
    const existing = (await db.query("SELECT raw_value FROM barcodes WHERE article_id = $1", [articleId])).rows[0];
    if (existing) throw Errors.invalidState(`Cet article a déjà un code-barres (${existing.raw_value}).`);
    return giveInternalBarcode(db, article);
  });
}

/** Crée en une transaction le code interne de chaque article actif sans code-barres (écran de la tablette). */
export async function generateMissingBarcodes(actorId: number) {
  return tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_ARTICLES");
    const articles = (await db.query(
      `SELECT a.id, a.reference, a.designation FROM articles a
        WHERE a.is_active AND NOT EXISTS (SELECT 1 FROM barcodes b WHERE b.article_id = a.id)
        ORDER BY lower(a.designation) FOR UPDATE OF a`,
    )).rows;
    const generated: { articleId: number; reference: string; designation: string; code: string }[] = [];
    for (const a of articles) {
      generated.push({ articleId: a.id, reference: a.reference, designation: a.designation, code: await giveInternalBarcode(db, a) });
    }
    return generated;
  });
}

/** Article désigné par un code : son code-barres, sa référence ART-…, ou sa Ref°. */
export async function findByCode(db: Pick<Db, "query">, normalized: string) {
  return (await db.query(
    `SELECT a.*, b.id AS barcode_id, b.raw_value AS barcode FROM articles a LEFT JOIN barcodes b ON b.article_id = a.id
      WHERE b.normalized_value = $1 OR upper(a.reference) = $1 OR upper(a.product_ref) = $1
      ORDER BY (b.normalized_value = $1) DESC NULLS LAST, (upper(a.reference) = $1) DESC LIMIT 1`,
    [normalized],
  )).rows[0];
}

/** Identifie un code : code-barres, puis référence interne ou Ref°, puis n° de série. */
export async function lookup(raw: string) {
  const normalized = Normalizer.code(raw ?? "");
  if (!normalized) return { status: "UNKNOWN" as const, rawValue: raw, matches: [] };
  const matches: { article: ReturnType<typeof toArticle>; matchedBy: string; serial?: ReturnType<typeof toSerial> }[] = [];
  const byBarcode = (await query(`SELECT ${articleSelect} WHERE b.normalized_value = $1`, [normalized]))[0];
  if (byBarcode) matches.push({ article: toArticle(byBarcode), matchedBy: "Code-barres" });
  const byRef = (await query(`SELECT ${articleSelect} WHERE upper(a.reference) = $1 OR upper(a.product_ref) = $1 ORDER BY (upper(a.reference) = $1) DESC`, [normalized]))[0];
  if (byRef && !matches.some((m) => m.article.id === byRef.id)) matches.push({ article: toArticle(byRef), matchedBy: "Référence" });
  const serials = await query("SELECT * FROM serial_numbers WHERE normalized_value = $1", [normalized]);
  for (const s of serials) {
    const row = (await query(`SELECT ${articleSelect} WHERE a.id = $1`, [s.article_id]))[0];
    if (row) matches.push({ article: toArticle(row), matchedBy: "N° de série", serial: toSerial(s) });
  }
  const status = matches.length === 0 ? "UNKNOWN" : matches.length === 1 ? "FOUND" : "MULTIPLE";
  return { status, rawValue: raw, matches };
}
