import { z } from "zod";
import { pool, tx, type Db } from "../db/pool.js";
import { DomainError } from "../domain/errors.js";
import { MANUAL_TYPES, type MovementType } from "../domain/model.js";
import { createArticleIn } from "./articles.js";
import { recordIn } from "./ledger.js";
import { scanIn, setCountIn } from "./inventory.js";
import { offlineAccountForDevices } from "./users.js";

/**
 * Synchronisation de l'application Android.
 *
 * L'application fonctionne EN LIGNE (elle appelle directement l'API). Le mode hors ligne n'est qu'un
 * secours : les écritures faites sans réseau sont gardées sur la tablette avec des identifiants
 * TEMPORAIRES, puis envoyées ici dans l'ordre où elles ont été faites. Le serveur :
 *   - rejoue chaque opération avec les mêmes règles métier que l'API en ligne ;
 *   - attribue les VRAIS identifiants et les références ART-xxxxxx (jamais la tablette) ;
 *   - renvoie la correspondance « identifiant temporaire → identifiant serveur » ;
 *   - ignore une opération déjà reçue (renvoi après une coupure) grâce aux UUID.
 *
 * Une opération refusée (ex. sortie d'un n° déjà sorti par quelqu'un d'autre entre-temps) est renvoyée
 * avec son motif : elle ne bloque pas les suivantes, sauf celles qui dépendent d'elle.
 */

const tempId = z.string().regex(/^tmp[:\-_].+/, "Identifiant temporaire attendu (préfixe « tmp: »)");
const idOrTemp = z.union([z.number().int().positive(), tempId]);
const isoDate = z.string().datetime({ offset: true }).optional().nullable();

const ArticleCreateOp = z.object({
  opId: z.string().uuid(),
  type: z.literal("article.create"),
  tempId,
  data: z.object({
    designation: z.string(),
    productRef: z.string().nullable().optional(),
    categoryId: z.number().int().positive().nullable().optional(),
    minimumQuantity: z.number().int().default(0),
    barcode: z.string().nullable().optional(),
    trackSerials: z.boolean().optional(),
    quantity: z.number().int().optional(),
    serialNumbers: z.array(z.string()).default([]),
    clientCreatedAt: isoDate,
  }),
});

const MovementRecordOp = z.object({
  opId: z.string().uuid(),
  type: z.literal("movement.record"),
  data: z.object({
    articleId: idOrTemp,
    movementType: z.enum(MANUAL_TYPES as [MovementType, ...MovementType[]]),
    quantity: z.number().int().nullable().optional(),
    serialNumbers: z.array(z.string()).default([]),
    reason: z.string().nullable().optional(),
    referenceDocument: z.string().nullable().optional(),
    idempotencyKey: z.string().min(8),
    clientCreatedAt: isoDate,
  }),
});

const InventoryScanOp = z.object({
  opId: z.string().uuid(),
  type: z.literal("inventory.scan"),
  data: z.object({
    // Un inventaire se démarre en ligne uniquement : la session a toujours un identifiant serveur.
    sessionId: z.number().int().positive(),
    code: z.string(),
    currentArticleId: idOrTemp.nullable().optional(),
    eventUuid: z.string().uuid(),
  }),
});

/** Nombre saisi à la main pour un article compté par quantité, en écart avec ce que la tablette affichait. */
const InventoryCountOp = z.object({
  opId: z.string().uuid(),
  type: z.literal("inventory.count"),
  data: z.object({
    sessionId: z.number().int().positive(),
    articleId: idOrTemp,
    delta: z.number().int(),
    eventUuid: z.string().uuid(),
  }),
});

export const SyncPushBody = z.object({
  deviceId: z.string().min(1).max(100),
  operations: z.array(z.discriminatedUnion("type", [ArticleCreateOp, MovementRecordOp, InventoryScanOp, InventoryCountOp])).max(1000),
});
export type SyncPushBody = z.infer<typeof SyncPushBody>;

type OpResult = {
  opId: string;
  type: string;
  status: "APPLIED" | "DUPLICATE" | "REJECTED";
  error?: { code: string; message: string };
  /** article.create : identifiant et référence attribués par le serveur. */
  mapping?: { tempId: string; id: number; reference: string };
  result?: unknown;
};

export async function push(actorId: number, body: SyncPushBody) {
  const idMap = new Map<string, number>();
  const failedTemps = new Set<string>();
  const results: OpResult[] = [];

  const resolve = (value: number | string | null | undefined): number | null | undefined => {
    if (typeof value !== "string") return value;
    if (idMap.has(value)) return idMap.get(value)!;
    throw new DomainError(
      "DEPENDENCY_FAILED",
      failedTemps.has(value)
        ? `L'opération dépend de ${value}, dont la création a été refusée.`
        : `Identifiant temporaire inconnu : ${value} (créez-le dans une opération précédente du même envoi).`,
      409,
    );
  };

  for (const op of body.operations) {
    try {
      // Chaque opération dans sa propre transaction : un refus n'annule pas les opérations précédentes.
      const outcome = await tx(async (db) => {
        switch (op.type) {
          case "article.create": {
            const created = await createArticleIn(db, actorId, {
              ...op.data,
              minimumQuantity: op.data.minimumQuantity ?? 0,
              clientUuid: op.opId,
              deviceId: body.deviceId,
              clientCreatedAt: op.data.clientCreatedAt ?? null,
            });
            idMap.set(op.tempId, created.id);
            return {
              status: created.replayed ? "DUPLICATE" : "APPLIED",
              mapping: { tempId: op.tempId, id: created.id, reference: created.reference },
            } as const;
          }
          case "movement.record": {
            const r = await recordIn(db, actorId, {
              articleId: resolve(op.data.articleId)!,
              type: op.data.movementType,
              quantity: op.data.quantity,
              serialNumbers: op.data.serialNumbers,
              reason: op.data.reason,
              referenceDocument: op.data.referenceDocument,
              idempotencyKey: op.data.idempotencyKey,
              deviceId: body.deviceId,
              clientCreatedAt: op.data.clientCreatedAt ?? null,
            });
            return { status: r.replayed ? "DUPLICATE" : "APPLIED", result: r } as const;
          }
          case "inventory.scan": {
            const r = await scanIn(db, actorId, op.data.sessionId, {
              code: op.data.code,
              currentArticleId: resolve(op.data.currentArticleId ?? null) ?? null,
              eventUuid: op.data.eventUuid,
              deviceId: body.deviceId,
            });
            return { status: "APPLIED", result: r } as const;
          }
          case "inventory.count": {
            const r = await setCountIn(db, actorId, op.data.sessionId, {
              articleId: resolve(op.data.articleId)!,
              delta: op.data.delta,
              eventUuid: op.data.eventUuid,
              deviceId: body.deviceId,
            });
            return { status: "APPLIED", result: r } as const;
          }
        }
      });
      results.push({ opId: op.opId, type: op.type, ...outcome });
    } catch (error) {
      if (op.type === "article.create") failedTemps.add(op.tempId);
      const e = error instanceof DomainError ? error : null;
      if (!e) {
        // Erreur technique (base indisponible…) : on s'arrête, la tablette renverra le reste plus tard.
        const pgCode = (error as any)?.code;
        if (!pgCode || pgCode.startsWith("08") || pgCode.startsWith("57")) throw error;
      }
      results.push({
        opId: op.opId,
        type: op.type,
        status: "REJECTED",
        error: e ? { code: e.code, message: e.message } : { code: "INTEGRITY", message: String((error as Error).message) },
      });
    }
  }
  return { results, idMap: Object.fromEntries(idMap) };
}

// ---------------------------------------------------------------- Pull : changements depuis un curseur

const TABLES: { name: string; columns: string }[] = [
  { name: "roles", columns: "id, name, is_admin, is_offline, permissions, updated_at" },
  // Pas d'empreinte PIN : un PIN de 4 à 6 chiffres se devine hors ligne à partir de son empreinte.
  // La connexion hors ligne demandera un appareil enregistré (à concevoir), pas un simple jeton utilisateur.
  { name: "users", columns: "id, display_name, role_id, is_active, must_change_pin, is_offline_account, updated_at" },
  { name: "categories", columns: "id, name, is_active, updated_at" },
  { name: "articles", columns: "id, reference, product_ref, designation, category_id, initial_quantity, minimum_quantity, current_quantity, image_path, is_active, created_at, updated_at, last_stock_movement_at, client_uuid, track_serials" },
  { name: "barcodes", columns: "id, article_id, raw_value, normalized_value, symbology, created_at" },
  { name: "serial_numbers", columns: "id, article_id, raw_value, normalized_value, status, created_at, updated_at" },
  { name: "inventory_sessions", columns: "id, reference, status, started_at, finished_at, posted_at, cancelled_at, started_by_user_id, posted_by_user_id, notes" },
  { name: "inventory_counts", columns: "id, session_id, article_id, theoretical_quantity, counted_quantity, count_started_at, count_last_scan_at" },
  { name: "stock_movements", columns: "id, article_id, movement_type, quantity, quantity_delta, balance_before, balance_after, reason, reference_document, serial_number_id, inventory_session_id, reversal_of_movement_id, idempotency_key, actor_user_id, created_at" },
  { name: "deleted_rows", columns: "table_name, row_id, deleted_at" },
];

/**
 * Renvoie toutes les lignes modifiées depuis [since] (0 = tout), au plus [limit] par table.
 * Rappeler avec le `cursor` renvoyé tant que `hasMore` est vrai.
 */
export async function pull(since: number, limit = 2000) {
  // Toutes les tables lues dans le même instantané : une écriture validée entre deux lectures
  // ne peut pas faire avancer le curseur au-delà d'une ligne non renvoyée.
  const client = await pool.connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const result = await pullIn(client, since, limit);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function pullIn(db: Db, since: number, limit: number) {
  const pages: Record<string, any[]> = {};
  let cursor: number | null = null;
  for (const t of TABLES) {
    const { rows } = await db.query(
      `SELECT ${t.columns}, row_version FROM ${t.name} WHERE row_version > $1 ORDER BY row_version LIMIT $2`,
      [since, limit],
    );
    pages[t.name] = rows;
    if (rows.length === limit) {
      const last = rows[rows.length - 1].row_version as number;
      cursor = cursor == null ? last : Math.min(cursor, last);
    }
  }
  const hasMore = cursor != null;
  if (cursor == null) {
    cursor = Math.max(since, ...Object.values(pages).flat().map((r) => r.row_version as number));
  } else {
    // Une table a été tronquée : les autres ne renvoient que jusqu'au même curseur (rien n'est sauté).
    for (const key of Object.keys(pages)) pages[key] = pages[key].filter((r) => r.row_version <= cursor!);
  }
  // Compte hors ligne partagé : seul compte dont l'empreinte PIN part sur les tablettes.
  const offlineAccount = await offlineAccountForDevices(db);
  return { cursor, hasMore, serverTime: new Date().toISOString(), offlineAccount, changes: pages };
}

