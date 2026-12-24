/** Vecteur de test partagé avec l'application Android (SyncCryptoTest.kt) : ne pas modifier sans elle. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatSyncKey, keyIdOf, open, parseSyncKey, requestAad, seal } from "../src/domain/syncCrypto.js";

const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
const iv = Buffer.from(Array.from({ length: 12 }, (_, i) => 0xa0 + i));

test("format de la clé : SK1 + base32 en groupes de 4, lecture tolérante", () => {
  const text = formatSyncKey(key);
  assert.equal(text, "SK1-AAAQ-EAYE-AUDA-OCAJ-BIFQ-YDIO-B4IB-CEQT-CQKR-MFYY-DENB-WHA5-DYPQ");
  assert.deepEqual(parseSyncKey(text), key);
  assert.deepEqual(parseSyncKey(text.toLowerCase().replace(/-/g, " ")), key);
  assert.throws(() => parseSyncKey("SK1-ABCD"));
});

test("AES-256-GCM : vecteur fixe, intégrité vérifiée", () => {
  assert.equal(keyIdOf(key), "630dcd2966c43366");
  const kid = keyIdOf(key);
  const sealed = seal(key, { hello: "stihl" }, requestAad(kid), iv);
  assert.equal(sealed.iv, "oKGio6Slpqeoqaqr");
  assert.equal(sealed.data, "nToUSCmnbZ1YR/SnbhKs/A2K5nB7hMvJHf5gDtpsi75f");
  assert.deepEqual(open(key, sealed, requestAad(kid)), { hello: "stihl" });
  assert.throws(() => open(key, sealed, requestAad("autre")));
  const tampered = { ...sealed, data: Buffer.from(Buffer.from(sealed.data, "base64").map((b, i) => (i === 0 ? b ^ 1 : b))).toString("base64") };
  assert.throws(() => open(key, tampered, requestAad(kid)));
});
