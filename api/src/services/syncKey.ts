import { config } from "../config.js";
import { pool, tx } from "../db/pool.js";
import { formatSyncKey, generateSyncKey, keyIdOf, open, seal, storageKey } from "../domain/syncCrypto.js";
import { requireActor } from "./actors.js";

/**
 * Clé de synchronisation des tablettes (« sync-key »).
 * Une seule clé active : en générer une nouvelle révoque l'ancienne immédiatement, et toutes les
 * tablettes doivent recevoir la nouvelle (QR code dans Paramètres > Serveur).
 */

type ActiveKey = { keyId: string; key: Buffer };

const AT_REST_AAD = "stihl-sync-key/at-rest";
let cache: { value: ActiveKey | null; loadedAt: number } | null = null;
// Relu au plus toutes les 5 s (plusieurs instances de l'API) ; vidé tout de suite après une rotation ici.
const CACHE_MS = 5_000;

const atRest = () => storageKey(config.syncKeySecret);

export async function activeKey(): Promise<ActiveKey | null> {
  if (cache && Date.now() - cache.loadedAt < CACHE_MS) return cache.value;
  const { rows } = await pool.query("SELECT key_id, sealed_key FROM sync_keys WHERE revoked_at IS NULL");
  let value: ActiveKey | null = null;
  if (rows[0]) {
    const sealed = JSON.parse(rows[0].sealed_key) as { iv: string; data: string };
    value = { keyId: rows[0].key_id, key: Buffer.from(open<string>(atRest(), sealed, AT_REST_AAD), "base64") };
  }
  cache = { value, loadedAt: Date.now() };
  return value;
}

/** Génère une nouvelle clé (administrateur) et révoque l'ancienne. La clé n'est renvoyée qu'ici. */
export async function regenerate(actorId: number) {
  const key = generateSyncKey();
  const keyId = keyIdOf(key);
  const created = await tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_USERS");
    await db.query("UPDATE sync_keys SET revoked_at = now() WHERE revoked_at IS NULL");
    const sealed = JSON.stringify(seal(atRest(), key.toString("base64"), AT_REST_AAD));
    const { rows } = await db.query(
      "INSERT INTO sync_keys(key_id, sealed_key, created_by) VALUES ($1, $2, $3) RETURNING created_at",
      [keyId, sealed, actorId],
    );
    return rows[0].created_at as Date;
  });
  cache = null;
  return { key: formatSyncKey(key), keyId, createdAt: created.toISOString() };
}

/** État pour le site web : jamais la clé elle-même. */
export async function status(actorId: number) {
  await requireActor(pool, actorId, "MANAGE_USERS");
  const { rows: keys } = await pool.query(
    `SELECT k.key_id, k.created_at, u.display_name
       FROM sync_keys k LEFT JOIN users u ON u.id = k.created_by WHERE k.revoked_at IS NULL`,
  );
  const { rows: devices } = await pool.query(
    `SELECT d.device_id, d.key_id, d.first_seen_at, d.last_seen_at, u.display_name
       FROM sync_devices d LEFT JOIN users u ON u.id = d.last_user_id ORDER BY d.last_seen_at DESC`,
  );
  const active = keys[0];
  return {
    configured: Boolean(active),
    keyId: active?.key_id ?? null,
    createdAt: active?.created_at?.toISOString() ?? null,
    createdBy: active?.display_name ?? null,
    devices: devices.map((d) => ({
      deviceId: d.device_id,
      usesCurrentKey: Boolean(active) && d.key_id === active.key_id,
      firstSeenAt: d.first_seen_at.toISOString(),
      lastSeenAt: d.last_seen_at.toISOString(),
      lastUser: d.display_name ?? null,
    })),
  };
}

const lastTouch = new Map<string, number>();

/** Mémorise la tablette (au plus une écriture par minute et par tablette). */
export async function touchDevice(deviceId: string, keyId: string, userId: number | null) {
  const now = Date.now();
  const key = `${deviceId}|${keyId}|${userId ?? ""}`;
  if ((lastTouch.get(key) ?? 0) > now - 60_000) return;
  lastTouch.set(key, now);
  await pool.query(
    `INSERT INTO sync_devices(device_id, key_id, last_user_id) VALUES ($1, $2, $3)
     ON CONFLICT (device_id) DO UPDATE
       SET key_id = EXCLUDED.key_id, last_seen_at = now(),
           last_user_id = COALESCE(EXCLUDED.last_user_id, sync_devices.last_user_id)`,
    [deviceId.slice(0, 100), keyId, userId],
  );
}

export const clearCacheForTests = () => {
  cache = null;
  lastTouch.clear();
};
