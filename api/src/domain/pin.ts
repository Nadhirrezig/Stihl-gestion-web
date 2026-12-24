import { pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Codes PIN : jamais stockés en clair. PBKDF2-HMAC-SHA256, 10 000 itérations, 256 bits,
 * sel aléatoire de 16 octets en Base64 : exactement le format de PinHasher.kt, pour que
 * les empreintes soient compatibles entre la tablette et le serveur.
 */
const ITERATIONS = 10_000;
const KEY_BYTES = 32;
const SALT_BYTES = 16;

export const PinHasher = {
  newSalt: () => randomBytes(SALT_BYTES).toString("base64"),
  hash: (pin: string, salt: string) =>
    pbkdf2Sync(pin, Buffer.from(salt, "base64"), ITERATIONS, KEY_BYTES, "sha256").toString("base64"),
  matches(pin: string, salt: string, expected: string): boolean {
    const a = Buffer.from(PinHasher.hash(pin, salt));
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  },
};

export const MAX_PIN_ATTEMPTS = 5;
export const LOCK_MILLIS = 30_000;
