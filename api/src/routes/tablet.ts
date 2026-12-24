import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { open, requestAad, responseAad, seal, SYNC_PROTOCOL_VERSION } from "../domain/syncCrypto.js";
import * as syncKey from "../services/syncKey.js";
import { pool } from "../db/pool.js";

/**
 * Canal chiffré des tablettes : POST /api/tablet.
 *
 * La tablette n'appelle jamais les autres routes en clair. Elle chiffre la requête complète
 * (méthode, chemin, jeton de connexion, corps) avec la sync-key et l'envoie ici ; le serveur la
 * déchiffre, l'exécute en interne sur la route normale (mêmes règles, mêmes droits), puis renvoie la
 * réponse chiffrée. Sur le réseau, on ne voit qu'une suite d'octets aléatoires.
 *
 * Protections :
 *   - mauvaise clé / clé révoquée → 401 SYNC_KEY_INVALID (rien n'est exécuté) ;
 *   - horodatage à ± 5 minutes et identifiant de requête à usage unique → un message capturé
 *     ne peut pas être rejoué ;
 *   - la réponse est liée à l'identifiant de SA requête (données authentifiées AES-GCM).
 */

/** Secret interne, différent à chaque démarrage : seul ce canal peut marquer une requête « tablette ». */
export const TUNNEL_SECRET = randomBytes(32).toString("hex");
export const TUNNEL_HEADER = "x-stihl-tablet-channel";

const MAX_SKEW_MS = 5 * 60_000;
let lastPurge = 0;

/** Vrai la première fois qu'un identifiant est vu (partagé entre instances et redémarrages, en base). */
async function rememberOnce(id: string, now: number): Promise<boolean> {
  if (now - lastPurge > 60_000) {
    lastPurge = now;
    await pool.query("DELETE FROM tablet_seen_requests WHERE expires_at < now()");
  }
  const { rowCount } = await pool.query(
    "INSERT INTO tablet_seen_requests (request_id, expires_at) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    [id, new Date(now + 2 * MAX_SKEW_MS)],
  );
  return rowCount === 1;
}

const Envelope = z.object({
  v: z.literal(SYNC_PROTOCOL_VERSION),
  kid: z.string().min(1).max(64),
  iv: z.string().min(1).max(64),
  data: z.string().min(1),
});

const Inner = z.object({
  id: z.string().uuid(),
  ts: z.number().int(),
  deviceId: z.string().min(1).max(100),
  method: z.enum(["GET", "POST", "PATCH", "PUT", "DELETE"]),
  path: z.string().regex(/^\/api\/(?!tablet(\/|\?|$))[^\s]*$/, "Chemin d'API attendu"),
  token: z.string().max(4096).nullable().optional(),
  body: z.unknown().optional(),
});

const invalidKey = {
  error: { code: "SYNC_KEY_INVALID", message: "Clé de synchronisation invalide ou remplacée : scannez la nouvelle clé (Paramètres > Serveur)." },
};

export function isTabletChannel(request: FastifyRequest): boolean {
  return request.headers[TUNNEL_HEADER] === TUNNEL_SECRET;
}

export async function registerTabletChannel(app: FastifyInstance) {
  // 1 Mo chiffré ≈ 750 Ko de données : large pour un envoi de 1000 opérations hors ligne.
  app.post("/api/tablet", { bodyLimit: 4 * 1024 * 1024 }, async (req, reply) => {
    const active = await syncKey.activeKey();
    if (!active) {
      return reply.code(403).send({
        error: { code: "SYNC_KEY_NOT_CONFIGURED", message: "Aucune clé de synchronisation : un administrateur doit en générer une dans le site web." },
      });
    }
    const envelope = Envelope.safeParse(req.body);
    if (!envelope.success || envelope.data.kid !== active.keyId) return reply.code(401).send(invalidKey);

    let decrypted: unknown;
    try {
      decrypted = open(active.key, envelope.data, requestAad(active.keyId));
    } catch {
      return reply.code(401).send(invalidKey);
    }
    // Message authentique mais mal formé : erreur de l'application, pas de la clé.
    const inner = Inner.parse(decrypted);
    const now = Date.now();
    if (Math.abs(now - inner.ts) > MAX_SKEW_MS) {
      return reply.code(401).send({
        error: { code: "CLOCK_SKEW", message: "L'heure de la tablette est trop différente de celle du serveur : corrigez la date et l'heure." },
      });
    }
    if (!(await rememberOnce(inner.id, now))) {
      return reply.code(409).send({ error: { code: "REPLAY", message: "Requête déjà reçue." } });
    }

    const res = await app.inject({
      method: inner.method,
      url: inner.path,
      headers: {
        [TUNNEL_HEADER]: TUNNEL_SECRET,
        "x-stihl-device-id": inner.deviceId,
        ...(inner.token ? { authorization: `Bearer ${inner.token}` } : {}),
        ...(inner.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      payload: inner.body !== undefined ? JSON.stringify(inner.body) : undefined,
    });

    let body: unknown = null;
    if (res.body) {
      try {
        body = JSON.parse(res.body);
      } catch {
        body = { raw: res.body };
      }
    }
    const userId = Number((res.headers["x-stihl-user-id"] as string | undefined) ?? NaN);
    syncKey.touchDevice(inner.deviceId, active.keyId, Number.isFinite(userId) ? userId : null).catch((e) => req.log.warn(e));

    return { v: SYNC_PROTOCOL_VERSION, ...seal(active.key, { status: res.statusCode, body }, responseAad(inner.id)) };
  });
}
