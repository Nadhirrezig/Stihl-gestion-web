import { randomUUID } from "node:crypto";
import { tx, query, STOCK_LOCK, type Db } from "../db/pool.js";
import { Errors } from "../domain/errors.js";
import { sessionReference, type ScanResult, type SessionStatus } from "../domain/model.js";
import { Normalizer } from "../domain/normalizer.js";
import { Validators } from "../domain/validators.js";
import { requireActor } from "./actors.js";
import { findByCode } from "./articles.js";
import { postMovement } from "./ledger.js";
import { sessionSelect, toSession, iso } from "./mappers.js";

/**
 * Sessions d'inventaire physique (reprise de InventoryRepository.kt).
 * - un seul inventaire ouvert à la fois ; il bloque les entrées et sorties ;
 * - le compteur de chaque article est indépendant ; article compté par quantité : chaque scan de son code
 *   ajoute 1, et le nombre peut être saisi à la main ; article suivi par n° de série : on scanne les n°,
 *   un n° déjà compté n'est jamais recompté ;
 * - chaque scan est journalisé immédiatement (journal immuable) ;
 * - le stock officiel n'est modifié qu'à la validation, en une seule transaction idempotente.
 */

export async function listSessions() {
  return (await query(`SELECT ${sessionSelect} ORDER BY s.started_at DESC LIMIT 200`)).map(toSession);
}

/**
 * Liste du site web : chaque inventaire avec ses totaux (articles, comptés, écarts).
 * Un article pas compté n'est un écart que si la validation a mis son stock à zéro.
 */
export async function listSessionsWithCounts() {
  const [sessions, totals] = await Promise.all([
    listSessions(),
    query(
      `SELECT c.session_id, count(*)::int AS articles,
              count(*) FILTER (WHERE c.count_started_at IS NOT NULL)::int AS counted,
              count(*) FILTER (WHERE c.counted_quantity <> c.theoretical_quantity
                AND (c.count_started_at IS NOT NULL OR (s.status = 'POSTED' AND s.include_uncounted_as_zero)))::int AS differences
         FROM inventory_counts c JOIN inventory_sessions s ON s.id = c.session_id
        GROUP BY c.session_id`,
    ),
  ]);
  const byId = new Map(totals.map((t) => [t.session_id, t]));
  return sessions.map((s) => {
    const t = byId.get(s.id);
    return { ...s, counts: { articles: t?.articles ?? 0, counted: t?.counted ?? 0, differences: t?.differences ?? 0 } };
  });
}

export async function activeSession() {
  const row = (await query(`SELECT ${sessionSelect} WHERE s.status IN ('IN_PROGRESS', 'REVIEW') LIMIT 1`))[0];
  return row ? toSession(row) : null;
}

export async function getSession(id: number) {
  const row = (await query(`SELECT ${sessionSelect} WHERE s.id = $1`, [id]))[0];
  if (!row) throw Errors.notFound("Inventaire");
  return toSession(row);
}

/** Lignes de comptage : théorique (snapshot), compté, écart. */
export async function sessionLines(sessionId: number) {
  const rows = await query(
    `SELECT c.*, a.reference, a.product_ref, a.designation, a.is_active
       FROM inventory_counts c JOIN articles a ON a.id = c.article_id
      WHERE c.session_id = $1 ORDER BY lower(a.designation)`,
    [sessionId],
  );
  return rows.map((r) => ({
    id: r.id,
    articleId: r.article_id,
    reference: r.reference,
    productRef: r.product_ref ?? null,
    designation: r.designation,
    articleActive: r.is_active,
    theoreticalQuantity: r.theoretical_quantity,
    countedQuantity: r.counted_quantity,
    isCounted: r.count_started_at != null,
    difference: r.counted_quantity - r.theoretical_quantity,
    countStartedAt: iso(r.count_started_at),
    countLastScanAt: iso(r.count_last_scan_at),
  }));
}

async function requireSession(db: Db, id: number, status: SessionStatus) {
  const session = (await db.query("SELECT * FROM inventory_sessions WHERE id = $1 FOR UPDATE", [id])).rows[0];
  if (!session) throw Errors.notFound("Inventaire");
  if (session.status !== status) {
    const messages: Partial<Record<SessionStatus, string>> = {
      POSTED: "Cet inventaire est validé : il n'est plus modifiable.",
      CANCELLED: "Cet inventaire est annulé.",
      REVIEW: "Le comptage est terminé : reprenez le comptage pour scanner à nouveau.",
    };
    throw Errors.invalidState(messages[session.status as SessionStatus] ?? "Action impossible dans l'état actuel de l'inventaire.");
  }
  return session;
}

/** Ouvre une session complète et enregistre le snapshot du stock théorique. */
export async function startSession(actorId: number, notes: string | null | undefined) {
  return tx(async (db) => {
    const actor = await requireActor(db, actorId, "INVENTORY_START");
    // Verrou exclusif : attend la fin des mouvements en cours, puis les bloque.
    await db.query("SELECT pg_advisory_xact_lock($1)", [STOCK_LOCK]);
    if ((await db.query("SELECT 1 FROM inventory_sessions WHERE status IN ('IN_PROGRESS','REVIEW')")).rows[0]) {
      throw Errors.invalidState("Un inventaire est déjà en cours : reprenez-le ou annulez-le.");
    }
    const n = (await db.query("SELECT nextval('inventory_ref_seq')::int AS n")).rows[0].n;
    const { rows } = await db.query(
      "INSERT INTO inventory_sessions(reference, status, started_by_user_id, notes) VALUES ($1, 'IN_PROGRESS', $2, $3) RETURNING id",
      [sessionReference(n), actor.id, Validators.optionalText(notes)],
    );
    const sessionId: number = rows[0].id;
    await db.query(
      `INSERT INTO inventory_counts(session_id, article_id, theoretical_quantity)
       SELECT $1, id, current_quantity FROM articles WHERE is_active`,
      [sessionId],
    );
    return sessionId;
  });
}

export type ScanOutcome = {
  result: ScanResult;
  rawValue: string;
  articleId: number | null;
  articleReference: string | null;
  articleDesignation: string | null;
  countedQuantity: number | null;
  message: string;
  isAccepted: boolean;
  selectsArticle: boolean;
};

async function outcomeOf(db: Pick<Db, "query">, event: any): Promise<ScanOutcome> {
  const article = event.article_id ? (await db.query("SELECT * FROM articles WHERE id = $1", [event.article_id])).rows[0] : null;
  const counted: number | null = article
    ? (await db.query("SELECT counted_quantity FROM inventory_counts WHERE session_id = $1 AND article_id = $2", [event.session_id, article.id])).rows[0]?.counted_quantity ?? null
    : null;
  const name = article?.designation ?? "";
  const code = event.raw_scanned_value;
  const result = event.result as ScanResult;
  const messages: Record<ScanResult, string> = {
    ACCEPTED: `+1 · ${name} : ${counted} compté(s)`,
    ARTICLE_SELECTED: `${name} : scannez maintenant chaque n° de série (${counted} compté(s)).`,
    DUPLICATE_SERIAL: `N° de série ${code} déjà scanné : non compté (${name} : ${counted} compté(s)).`,
    SERIAL_OTHER_ARTICLE: article
      ? `Le n° ${code} appartient à « ${name} » : non compté. Scannez d'abord le code-barres de cet article.`
      : `Le n° ${code} n'appartient pas à l'article en cours : non compté.`,
    UNKNOWN_CODE: `Code inconnu : ${code}. Rien n'a été compté.`,
    AMBIGUOUS_SERIAL: "Ce n° de série existe sur plusieurs articles : scannez d'abord le code-barres de l'article.",
    ARCHIVED_ARTICLE: `${name} est archivé : non compté. Réactivez la fiche si l'article est présent.`,
    MANUAL: `${name} : ${counted} compté(s)`,
    UNDO: `Scan annulé · ${name} : ${counted} compté(s)`,
  };
  return {
    result,
    rawValue: code,
    articleId: article?.id ?? null,
    articleReference: article?.reference ?? null,
    articleDesignation: article?.designation ?? null,
    countedQuantity: counted,
    message: messages[result],
    isAccepted: result === "ACCEPTED" || result === "MANUAL",
    selectsArticle: result === "ACCEPTED" || result === "MANUAL" || result === "ARTICLE_SELECTED" || result === "DUPLICATE_SERIAL",
  };
}

async function getOrCreateCount(db: Db, sessionId: number, article: any) {
  const existing = (await db.query(
    "SELECT * FROM inventory_counts WHERE session_id = $1 AND article_id = $2 FOR UPDATE",
    [sessionId, article.id],
  )).rows[0];
  if (existing) return existing;
  // Article créé après l'ouverture de la session : snapshot pris à son premier comptage.
  return (await db.query(
    `INSERT INTO inventory_counts(session_id, article_id, theoretical_quantity) VALUES ($1,$2,$3)
     ON CONFLICT (session_id, article_id) DO UPDATE SET session_id = EXCLUDED.session_id RETURNING *`,
    [sessionId, article.id, article.current_quantity],
  )).rows[0];
}

export type ScanInput = { code: string; currentArticleId?: number | null; eventUuid: string; deviceId?: string | null };

/**
 * Scan d'inventaire, dans l'ordre « code-barres une fois, puis n° de série » :
 * 1. n° de série de l'article en cours → +1, ou non compté s'il l'est déjà ;
 * 2. code-barres ou référence → l'article devient l'article en cours : +1 s'il se compte par quantité,
 *    rien n'est compté s'il est suivi par n° de série ;
 * 3. n° de série d'un autre article → refusé tant qu'un article est en cours ;
 *    sans article en cours, un n° de série unique est compté et sélectionne son article.
 * [eventUuid] rend le rejeu d'un même scan sans effet.
 */
export async function scanIn(db: Db, actorId: number, sessionId: number, input: ScanInput): Promise<ScanOutcome> {
  if (!input.eventUuid) throw Errors.validation("Identifiant de scan manquant.");
  const replay = (await db.query("SELECT * FROM inventory_scan_events WHERE event_uuid = $1", [input.eventUuid])).rows[0];
  if (replay) return outcomeOf(db, replay);
  const actor = await requireActor(db, actorId, "INVENTORY_COUNT");
  await requireSession(db, sessionId, "IN_PROGRESS");
  const raw = input.code ?? "";
  const normalized = Normalizer.code(raw);
  if (!normalized) throw Errors.validation("Code vide.");

  const event = (result: ScanResult, article: any, opts: { delta?: number; mode?: "ARTICLE" | "SERIAL"; barcodeId?: number | null; serialId?: number | null } = {}) => ({
    result,
    article_id: article?.id ?? null,
    quantity_delta: opts.delta ?? 0,
    scan_mode: opts.mode ?? "SERIAL",
    barcode_id: opts.barcodeId ?? null,
    serial_number_id: opts.serialId ?? null,
  });

  const addOne = async (article: any) => {
    const count = await getOrCreateCount(db, sessionId, article);
    await db.query(
      `UPDATE inventory_counts SET counted_quantity = counted_quantity + 1,
              count_started_at = COALESCE(count_started_at, now()), count_last_scan_at = now() WHERE id = $1`,
      [count.id],
    );
  };

  const countSerial = async (article: any, serial: any) => {
    if (!article.is_active) return event("ARCHIVED_ARTICLE", article, { serialId: serial.id });
    const already = (await db.query(
      `SELECT COALESCE(sum(quantity_delta), 0)::int AS n FROM inventory_scan_events
        WHERE session_id = $1 AND serial_number_id = $2 AND result IN ('ACCEPTED', 'UNDO')`,
      [sessionId, serial.id],
    )).rows[0].n;
    if (already > 0) return event("DUPLICATE_SERIAL", article, { serialId: serial.id });
    await addOne(article);
    return event("ACCEPTED", article, { delta: 1, serialId: serial.id });
  };

  const current = input.currentArticleId
    ? (await db.query("SELECT * FROM articles WHERE id = $1", [input.currentArticleId])).rows[0]
    : null;
  const serialMatches = (await db.query("SELECT * FROM serial_numbers WHERE normalized_value = $1", [normalized])).rows;
  const currentSerial = current ? serialMatches.find((s) => s.article_id === current.id) : undefined;
  const codeArticle = await findByCode(db, normalized);
  const barcodeId = codeArticle && codeArticle.barcode && Normalizer.code(codeArticle.barcode) === normalized ? codeArticle.barcode_id : null;

  let e;
  if (current && currentSerial) {
    e = await countSerial(current, currentSerial);
  } else if (codeArticle) {
    if (codeArticle.is_active && !codeArticle.track_serials) {
      await addOne(codeArticle);
      e = event("ACCEPTED", codeArticle, { delta: 1, mode: "ARTICLE", barcodeId });
    } else if (codeArticle.is_active) {
      await getOrCreateCount(db, sessionId, codeArticle);
      e = event("ARTICLE_SELECTED", codeArticle, { mode: "ARTICLE", barcodeId });
    } else {
      e = event("ARCHIVED_ARTICLE", codeArticle, { mode: "ARTICLE", barcodeId });
    }
  } else if (serialMatches.length === 0) {
    e = event("UNKNOWN_CODE", current);
  } else if (current) {
    const only = serialMatches.length === 1 ? serialMatches[0] : null;
    const owner = only ? (await db.query("SELECT * FROM articles WHERE id = $1", [only.article_id])).rows[0] : null;
    e = event("SERIAL_OTHER_ARTICLE", owner, { serialId: only?.id });
  } else if (serialMatches.length > 1) {
    e = event("AMBIGUOUS_SERIAL", null);
  } else {
    const serial = serialMatches[0];
    const owner = (await db.query("SELECT * FROM articles WHERE id = $1", [serial.article_id])).rows[0];
    if (!owner) throw Errors.notFound("Article");
    e = await countSerial(owner, serial);
  }
  const inserted = (await db.query(
    `INSERT INTO inventory_scan_events(event_uuid, session_id, article_id, barcode_id, serial_number_id, raw_scanned_value,
        scan_mode, result, quantity_delta, actor_user_id, device_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
    [input.eventUuid, sessionId, e.article_id, e.barcode_id, e.serial_number_id, Normalizer.cleanRaw(raw), e.scan_mode, e.result,
      e.quantity_delta, actor.id, input.deviceId ?? null],
  )).rows[0];
  return outcomeOf(db, inserted);
}

export async function scan(actorId: number, sessionId: number, input: ScanInput) {
  try {
    return await tx((db) => scanIn(db, actorId, sessionId, input));
  } catch (error: any) {
    // Même scan envoyé deux fois en même temps : le second renvoie le résultat du premier.
    if (error?.code === "23505" && String(error?.constraint).includes("event_uuid")) {
      return tx((db) => scanIn(db, actorId, sessionId, input));
    }
    throw error;
  }
}

export type CountInput = {
  articleId: number;
  /** Nombre total compté (saisi en ligne). */
  quantity?: number;
  /** Écart ajouté au compteur (saisi hors ligne : ne remplace pas ce que d'autres ont compté entre-temps). */
  delta?: number;
  eventUuid: string;
  deviceId?: string | null;
};

/** Nombre saisi à la main pour un article compté par quantité (0 = plus rien en rayon). Journalisé comme un scan. */
export async function setCountIn(db: Db, actorId: number, sessionId: number, input: CountInput): Promise<ScanOutcome> {
  const replay = (await db.query("SELECT * FROM inventory_scan_events WHERE event_uuid = $1", [input.eventUuid])).rows[0];
  if (replay) return outcomeOf(db, replay);
  const actor = await requireActor(db, actorId, "INVENTORY_COUNT");
  await requireSession(db, sessionId, "IN_PROGRESS");
  const article = (await db.query("SELECT * FROM articles WHERE id = $1", [input.articleId])).rows[0];
  if (!article) throw Errors.notFound("Article");
  if (!article.is_active) throw Errors.invalidState(`${article.designation} est archivé : non compté.`);
  if (article.track_serials) throw Errors.validation("Cet article est suivi par n° de série : scannez le n° de chaque pièce.");
  const count = await getOrCreateCount(db, sessionId, article);
  const quantity = Validators.nonNegativeQuantity(input.quantity ?? count.counted_quantity + (input.delta ?? 0), "Le nombre compté");
  await db.query(
    `UPDATE inventory_counts SET counted_quantity = $2, count_started_at = COALESCE(count_started_at, now()), count_last_scan_at = now()
      WHERE id = $1`,
    [count.id, quantity],
  );
  const inserted = (await db.query(
    `INSERT INTO inventory_scan_events(event_uuid, session_id, article_id, raw_scanned_value, scan_mode, result, quantity_delta, actor_user_id, device_id)
     VALUES ($1,$2,$3,$4,'ARTICLE','MANUAL',$5,$6,$7) RETURNING *`,
    [input.eventUuid, sessionId, article.id, String(quantity), quantity - count.counted_quantity, actor.id, input.deviceId ?? null],
  )).rows[0];
  return outcomeOf(db, inserted);
}

export const setCount = (actorId: number, sessionId: number, input: CountInput) => tx((db) => setCountIn(db, actorId, sessionId, input));

/** Annule le dernier scan accepté par un événement correctif (jamais de suppression). */
export async function undoLastScan(actorId: number, sessionId: number) {
  return tx(async (db) => {
    const actor = await requireActor(db, actorId, "INVENTORY_COUNT");
    await requireSession(db, sessionId, "IN_PROGRESS");
    const last = (await db.query(
      `SELECT e.* FROM inventory_scan_events e
        WHERE e.session_id = $1 AND e.result IN ('ACCEPTED', 'MANUAL')
          AND NOT EXISTS (SELECT 1 FROM inventory_scan_events u WHERE u.cancels_event_id = e.id)
        ORDER BY e.id DESC LIMIT 1`,
      [sessionId],
    )).rows[0];
    if (!last) throw Errors.invalidState("Aucun scan à annuler.");
    const undo = (await db.query(
      `INSERT INTO inventory_scan_events(event_uuid, session_id, article_id, barcode_id, serial_number_id, raw_scanned_value,
          scan_mode, result, quantity_delta, reason, cancels_event_id, actor_user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'UNDO',$10,'Annulation du dernier scan',$8,$9) RETURNING *`,
      [randomUUID(), sessionId, last.article_id, last.barcode_id, last.serial_number_id, last.raw_scanned_value, last.scan_mode, last.id, actor.id, -last.quantity_delta],
    )).rows[0];
    const count = (await db.query("SELECT * FROM inventory_counts WHERE session_id = $1 AND article_id = $2 FOR UPDATE", [sessionId, last.article_id])).rows[0];
    if (!count) throw Errors.integrity("Compteur introuvable.");
    const remaining = count.counted_quantity - last.quantity_delta;
    const stillCounted = remaining > 0 || (await db.query(
      `SELECT 1 FROM inventory_scan_events e WHERE e.session_id = $1 AND e.article_id = $2 AND e.result IN ('ACCEPTED', 'MANUAL')
          AND NOT EXISTS (SELECT 1 FROM inventory_scan_events u WHERE u.cancels_event_id = e.id) LIMIT 1`,
      [sessionId, last.article_id],
    )).rows.length > 0;
    await db.query(
      `UPDATE inventory_counts SET counted_quantity = $2,
          count_started_at = CASE WHEN $3 THEN count_started_at ELSE NULL END,
          count_last_scan_at = CASE WHEN $3 THEN now() ELSE NULL END WHERE id = $1`,
      [count.id, remaining, stillCounted],
    );
    return outcomeOf(db, undo);
  });
}

export async function finishCounting(actorId: number, sessionId: number) {
  await tx(async (db) => {
    await requireActor(db, actorId, "INVENTORY_COUNT");
    await requireSession(db, sessionId, "IN_PROGRESS");
    await db.query("UPDATE inventory_sessions SET status = 'REVIEW', finished_at = now() WHERE id = $1", [sessionId]);
  });
}

export async function resumeCounting(actorId: number, sessionId: number) {
  await tx(async (db) => {
    await requireActor(db, actorId, "INVENTORY_COUNT");
    await requireSession(db, sessionId, "REVIEW");
    await db.query("UPDATE inventory_sessions SET status = 'IN_PROGRESS', finished_at = NULL WHERE id = $1", [sessionId]);
  });
}

/** Annule la session : aucun impact sur le stock officiel. */
export async function cancelSession(actorId: number, sessionId: number) {
  await tx(async (db) => {
    await requireActor(db, actorId, "INVENTORY_CANCEL");
    const session = (await db.query("SELECT * FROM inventory_sessions WHERE id = $1 FOR UPDATE", [sessionId])).rows[0];
    if (!session) throw Errors.notFound("Inventaire");
    if (!["IN_PROGRESS", "REVIEW"].includes(session.status)) throw Errors.invalidState("Cet inventaire est déjà clôturé.");
    await db.query("UPDATE inventory_sessions SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1", [sessionId]);
  });
}

/**
 * Validation atomique et idempotente : un mouvement INVENTORY_GAIN / INVENTORY_LOSS par article compté par
 * quantité, ou par n° de série retrouvé ou manquant (aucun si l'écart est nul), puis verrouille la session en POSTED.
 */
export async function postSession(actorId: number, sessionId: number, includeUncountedAsZero: boolean) {
  return tx(async (db) => {
    const session = (await db.query("SELECT * FROM inventory_sessions WHERE id = $1 FOR UPDATE", [sessionId])).rows[0];
    if (!session) throw Errors.notFound("Inventaire");
    if (session.status === "POSTED") {
      const n = (await db.query("SELECT count(*)::int AS n FROM stock_movements WHERE inventory_session_id = $1", [sessionId])).rows[0].n;
      return { adjustments: n, alreadyPosted: true };
    }
    const actor = await requireActor(db, actorId, "INVENTORY_POST");
    if (session.status !== "REVIEW") throw Errors.invalidState("Terminez le comptage avant de valider l'inventaire.");
    const reason = `Inventaire ${session.reference}`;
    let adjustments = 0;
    const counts = (await db.query("SELECT * FROM inventory_counts WHERE session_id = $1 ORDER BY id", [sessionId])).rows;
    for (const count of counts) {
      const isCounted = count.count_started_at != null;
      if (!isCounted && !includeUncountedAsZero) continue;
      const article = (await db.query("SELECT * FROM articles WHERE id = $1 FOR UPDATE", [count.article_id])).rows[0];
      if (!article) throw Errors.notFound("Article");
      if (article.current_quantity !== count.theoretical_quantity) {
        throw Errors.integrity(`Le stock de ${article.reference} a changé depuis l'ouverture de l'inventaire : validation impossible.`);
      }
      if (!article.track_serials) {
        const gap = (isCounted ? count.counted_quantity : 0) - article.current_quantity;
        if (gap === 0) continue;
        await postMovement(db, {
          articleId: article.id,
          type: gap > 0 ? "INVENTORY_GAIN" : "INVENTORY_LOSS",
          quantity: Math.abs(gap),
          delta: gap,
          actorId: actor.id,
          reason,
          referenceDocument: session.reference,
          inventorySessionId: sessionId,
          idempotencyKey: `INV-${sessionId}-A${article.id}`,
        });
        adjustments++;
        continue;
      }
      const found = new Set<number>(
        isCounted
          ? (await db.query(
              `SELECT serial_number_id FROM inventory_scan_events WHERE session_id = $1 AND article_id = $2
                 AND serial_number_id IS NOT NULL AND result IN ('ACCEPTED', 'UNDO')
               GROUP BY serial_number_id HAVING sum(quantity_delta) > 0`,
              [sessionId, article.id],
            )).rows.map((r) => r.serial_number_id)
          : [],
      );
      const serials = (await db.query("SELECT * FROM serial_numbers WHERE article_id = $1 ORDER BY id FOR UPDATE", [article.id])).rows;
      for (const serial of serials) {
        const isFound = found.has(serial.id);
        const gain = isFound && serial.status !== "IN_STOCK";
        const loss = !isFound && serial.status === "IN_STOCK";
        if (!gain && !loss) continue;
        await db.query("UPDATE serial_numbers SET status = $2, updated_at = now() WHERE id = $1", [serial.id, gain ? "IN_STOCK" : "OUT_OF_STOCK"]);
        await postMovement(db, {
          articleId: article.id,
          type: gain ? "INVENTORY_GAIN" : "INVENTORY_LOSS",
          quantity: 1,
          delta: gain ? 1 : -1,
          actorId: actor.id,
          reason,
          referenceDocument: session.reference,
          serialNumberId: serial.id,
          inventorySessionId: sessionId,
          idempotencyKey: `INV-${sessionId}-S${serial.id}`,
        });
        adjustments++;
      }
    }
    await db.query(
      `UPDATE inventory_sessions SET status = 'POSTED', posted_at = now(), posted_by_user_id = $2, include_uncounted_as_zero = $3
        WHERE id = $1`,
      [sessionId, actor.id, includeUncountedAsZero],
    );
    return { adjustments, alreadyPosted: false };
  });
}
