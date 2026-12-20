import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

/**
 * Chiffrement des échanges tablette ↔ serveur avec la clé de synchronisation (« sync-key »).
 *
 *  - La clé : 256 bits aléatoires, générés par le serveur, affichés une seule fois dans le site web
 *    (texte « SK1-XXXX-… » en base32 et QR code scanné par la tablette).
 *  - Chaque requête et chaque réponse est chiffrée en AES-256-GCM (chiffrement + intégrité) avec un
 *    nonce aléatoire de 96 bits : le même contenu n'est jamais chiffré deux fois de la même façon.
 *  - Les données authentifiées (AAD) lient une réponse à SA requête : impossible de rejouer une
 *    ancienne réponse ou de l'échanger avec une autre.
 *  - [keyId] (empreinte SHA-256 tronquée) permet de dire « mauvaise clé » sans rien révéler de la clé.
 *
 * Le même format est implémenté côté Android (SyncCrypto.kt) : toute modification doit être faite
 * des deux côtés (voir test/syncCrypto.test.ts pour le vecteur de test partagé).
 */

export const SYNC_PROTOCOL_VERSION = 1;
export const KEY_TEXT_PREFIX = "SK1";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export type SealedEnvelope = { v: number; kid?: string; iv: string; data: string };

export const generateSyncKey = (): Buffer => randomBytes(KEY_BYTES);

/** Empreinte publique de la clé (16 caractères hexadécimaux). */
export const keyIdOf = (key: Buffer): string => createHash("sha256").update(key).digest("hex").slice(0, 16);

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error(`Caractère invalide : ${char}`);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Texte affiché à l'administrateur : « SK1-ABCD-EFGH-… » (52 caractères base32 en groupes de 4). */
export function formatSyncKey(key: Buffer): string {
  const groups = base32Encode(key).match(/.{1,4}/g) ?? [];
  return [KEY_TEXT_PREFIX, ...groups].join("-");
}

/** Lecture tolérante (saisie à la main) : espaces, tirets, minuscules, 0/1/8 lus comme O/I/B. */
export function parseSyncKey(text: string): Buffer {
  let compact = text.toUpperCase().replace(/[\s-]/g, "");
  if (compact.startsWith(KEY_TEXT_PREFIX)) compact = compact.slice(KEY_TEXT_PREFIX.length);
  compact = compact.replace(/0/g, "O").replace(/1/g, "I").replace(/8/g, "B");
  const key = base32Decode(compact);
  if (key.length !== KEY_BYTES || compact.length !== 52) throw new Error("Clé de synchronisation invalide.");
  return key;
}

export const requestAad = (kid: string) => `stihl-sync/v${SYNC_PROTOCOL_VERSION}/request/${kid}`;
export const responseAad = (requestId: string) => `stihl-sync/v${SYNC_PROTOCOL_VERSION}/response/${requestId}`;

export function seal(key: Buffer, plaintext: unknown, aad: string, iv: Buffer = randomBytes(IV_BYTES)): { iv: string; data: string } {
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const body = Buffer.concat([cipher.update(JSON.stringify(plaintext), "utf8"), cipher.final(), cipher.getAuthTag()]);
  return { iv: iv.toString("base64"), data: body.toString("base64") };
}

/** Déchiffre et vérifie l'intégrité ; lève une erreur si la clé, l'AAD ou le contenu ne correspondent pas. */
export function open<T = unknown>(key: Buffer, envelope: { iv: string; data: string }, aad: string): T {
  const iv = Buffer.from(envelope.iv, "base64");
  const raw = Buffer.from(envelope.data, "base64");
  if (iv.length !== IV_BYTES || raw.length < TAG_BYTES) throw new Error("Enveloppe invalide.");
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_BYTES });
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
  const plain = Buffer.concat([decipher.update(raw.subarray(0, raw.length - TAG_BYTES)), decipher.final()]);
  return JSON.parse(plain.toString("utf8")) as T;
}

/** Clé de stockage : la clé de synchronisation est gardée chiffrée en base avec un secret du serveur. */
export function storageKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "stihl-sync-key-at-rest", "aes-256-gcm", KEY_BYTES));
}
