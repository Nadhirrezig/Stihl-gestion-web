/**
 * Scénario complet contre une vraie base PostgreSQL (DATABASE_URL, base jetable : elle est vidée).
 *   DATABASE_URL=postgres://… npm test
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";

process.env.NODE_ENV = "test";
const { pool } = await import("../src/db/pool.js");
const { migrate } = await import("../src/db/migrate.js");
const { ensureDefaults } = await import("../src/services/users.js");
const { buildServer } = await import("../src/server.js");
const crypto = await import("../src/domain/syncCrypto.js");

let app: Awaited<ReturnType<typeof buildServer>>;
let admin = "";

/** Clé de synchronisation active (générée dans before) : les routes tablettes passent par le canal chiffré. */
let syncKeyText = "";

async function tablet(method: string, url: string, body?: unknown, token: string | null = admin, keyText = syncKeyText, id: string = randomUUID()) {
  const key = crypto.parseSyncKey(keyText);
  const kid = crypto.keyIdOf(key);
  const inner = { id, ts: Date.now(), deviceId: "tab-test", method, path: url, token: token || null, body };
  const res = await app.inject({
    method: "POST",
    url: "/api/tablet",
    payload: { v: 1, kid, ...crypto.seal(key, inner, crypto.requestAad(kid)) },
  });
  const outer = JSON.parse(res.body);
  if (res.statusCode !== 200) return { status: res.statusCode, body: outer, outer: true };
  const opened = crypto.open<{ status: number; body: any }>(key, outer, crypto.responseAad(id));
  return { status: opened.status, body: opened.body, outer: false };
}

const viaTablet = (url: string, body: any) => url.startsWith("/api/sync/") || body?.purpose === "offline-sync";

async function call(method: string, url: string, body?: unknown, token = admin) {
  if (syncKeyText && viaTablet(url, body)) return tablet(method, url, body, token);
  const res = await app.inject({
    method: method as any,
    url,
    payload: body as any,
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
}

before(async () => {
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate();
  await ensureDefaults();
  app = await buildServer();
  const login = await call("POST", "/api/auth/login", { userId: 1, pin: "0000" }, "");
  assert.equal(login.status, 200);
  assert.equal(login.body.user.mustChangePin, true);
  admin = login.body.token;
  const changed = await call("POST", "/api/auth/change-pin", { newPin: "1234" });
  assert.equal(changed.status, 200);
  const generated = await call("POST", "/api/sync-key/regenerate");
  assert.equal(generated.status, 201);
  syncKeyText = generated.body.key;
});

after(async () => {
  await app?.close();
  await pool.end();
});

test("connexion : PIN faux, blocage après 5 essais, pas d'accès sans jeton", async () => {
  const roles = await call("GET", "/api/roles");
  const operator = roles.body.find((r: any) => r.name === "Opérateur");
  const created = await call("POST", "/api/users", { displayName: "Karim", roleId: operator.id, pin: "4321" });
  assert.equal(created.status, 201);
  for (let i = 0; i < 4; i++) {
    const r = await call("POST", "/api/auth/login", { userId: created.body.id, pin: "0000" }, "");
    assert.equal(r.body.error.code, "WRONG_PIN");
  }
  const locked = await call("POST", "/api/auth/login", { userId: created.body.id, pin: "0000" }, "");
  assert.equal(locked.body.error.code, "LOCKED");
  assert.equal((await call("GET", "/api/articles", undefined, "")).status, 401);
});

test("droits : un opérateur ne peut ni gérer les comptes ni démarrer un inventaire", async () => {
  const roles = await call("GET", "/api/roles");
  const operator = roles.body.find((r: any) => r.name === "Opérateur");
  const u = await call("POST", "/api/users", { displayName: "Sami", roleId: operator.id, pin: "5555" });
  const token = (await call("POST", "/api/auth/login", { userId: u.body.id, pin: "5555" }, "")).body.token;
  assert.equal((await call("GET", "/api/users", undefined, token)).status, 403);
  const start = await call("POST", "/api/inventory/sessions", {}, token);
  assert.equal(start.status, 403);
  assert.match(start.body.error.message, /démarrer un inventaire/);
});

test("article, mouvements, idempotence, stock jamais négatif, contrepassation", async () => {
  const cat = await call("POST", "/api/categories", { name: "Filtres" });
  const art = await call("POST", "/api/articles", {
    designation: "Filtre à air",
    categoryId: cat.body.id,
    minimumQuantity: 1,
    barcode: "0000000000048",
    serialNumbers: ["FA-001", "FA-002", "FA-003"],
  });
  assert.equal(art.status, 201);
  assert.match(art.body.reference, /^ART-\d{6}$/);
  const articleId = art.body.id;

  const key = randomUUID();
  const out = await call("POST", "/api/movements", { articleId, type: "STOCK_OUT", serialNumbers: ["fa-001", "FA-002"], reason: "Vente", idempotencyKey: key });
  assert.equal(out.status, 201);
  assert.equal(out.body.balanceAfter, 1);
  const replay = await call("POST", "/api/movements", { articleId, type: "STOCK_OUT", serialNumbers: ["FA-001", "FA-002"], reason: "Vente", idempotencyKey: key });
  assert.equal(replay.body.replayed, true);
  assert.equal((await call("GET", `/api/articles/${articleId}`)).body.currentQuantity, 1);

  const noReason = await call("POST", "/api/movements", { articleId, type: "STOCK_OUT", serialNumbers: ["FA-003"], idempotencyKey: randomUUID() });
  assert.equal(noReason.body.error.message, "Le motif est obligatoire pour cette opération.");
  const notInStock = await call("POST", "/api/movements", { articleId, type: "STOCK_OUT", serialNumbers: ["FA-001"], reason: "x", idempotencyKey: randomUUID() });
  assert.equal(notInStock.body.error.code, "SERIAL_STATE");
  const barcodeAsSerial = await call("POST", "/api/movements", { articleId, type: "STOCK_IN", serialNumbers: ["0000000000048"], idempotencyKey: randomUUID() });
  assert.match(barcodeAsSerial.body.error.message, /code-barres de l'article/);

  const history = await call("GET", `/api/movements?articleId=${articleId}`);
  const lastOut = history.body.find((m: any) => m.type === "STOCK_OUT");
  const rev = await call("POST", `/api/movements/${lastOut.id}/reverse`, { reason: "Erreur", idempotencyKey: randomUUID() });
  assert.equal(rev.status, 201);
  const again = await call("POST", `/api/movements/${lastOut.id}/reverse`, { reason: "Erreur", idempotencyKey: randomUUID() });
  assert.equal(again.body.error.code, "ALREADY_REVERSED");

  const archive = await call("POST", `/api/articles/${articleId}/archive`, { archived: true });
  assert.equal(archive.body.error.code, "INVALID_STATE");
  assert.deepEqual((await call("GET", "/api/integrity")).body.issues, []);
});

test("Ref° : facultative, modifiable, unique, trouvée par la recherche et envoyée aux tablettes", async () => {
  const create = (body: object) => call("POST", "/api/articles", { designation: "Crépine", ...body });
  const a = await create({ productRef: " 0000-007-3600 " });
  const b = await create({ productRef: "z28-8m0" });
  const without = [await create({}), await create({ productRef: "  " })];
  assert.deepEqual([a, b, ...without].map((r) => r.status), [201, 201, 201, 201]);
  const get = async (id: number) => (await call("GET", `/api/articles/${id}`)).body;
  assert.equal((await get(a.body.id)).productRef, "0000-007-3600");
  assert.match((await get(a.body.id)).reference, /^ART-\d{6}$/);
  for (const r of without) assert.equal((await get(r.body.id)).productRef, null);

  const taken = await create({ productRef: "Z28-8M0" });
  assert.equal(taken.body.error.code, "VALIDATION");
  assert.match(taken.body.error.message, /déjà celle de l'article Crépine/);
  assert.deepEqual((await call("GET", "/api/articles?q=007-3600")).body.map((x: any) => x.id), [a.body.id]);

  // La tablette actuelle modifie un article sans envoyer la Ref° : elle est gardée.
  const patch = (body: object) => call("PATCH", `/api/articles/${a.body.id}`, { designation: "Crépine HL", minimumQuantity: 2, ...body });
  assert.equal((await patch({})).status, 200);
  assert.equal((await get(a.body.id)).productRef, "0000-007-3600");
  assert.equal((await patch({ productRef: "Z28-8M0" })).body.error.code, "VALIDATION");
  assert.equal((await patch({ productRef: "0000-007-3601" })).status, 200);
  const pulled = (await call("GET", "/api/sync/pull?since=0")).body.changes.articles.find((x: any) => x.id === a.body.id);
  assert.equal(pulled.product_ref, "0000-007-3601");
  assert.equal((await patch({ productRef: null })).status, 200);
  assert.equal((await get(a.body.id)).productRef, null);
});

/** Compte de test avec un rôle donné : renvoie son jeton. */
async function signIn(displayName: string, roleName: string, pin: string) {
  const role = (await call("GET", "/api/roles")).body.find((r: any) => r.name === roleName);
  const u = await call("POST", "/api/users", { displayName, roleId: role.id, pin });
  return (await call("POST", "/api/auth/login", { userId: u.body.id, pin }, "")).body.token as string;
}
const stockOf = async (articleId: number) => (await call("GET", `/api/articles/${articleId}`)).body.currentQuantity;

test("article par quantité : entrée, sortie, retour, annulation, suivi modifiable seulement sans stock", async () => {
  const operator = await signIn("Omar", "Opérateur", "1111");
  const { id: articleId } = (await call("POST", "/api/articles", { designation: "Bougie", productRef: "BG-1", quantity: 5 })).body;
  assert.equal(await stockOf(articleId), 5);
  const move = (type: string, quantity: number, token = admin, key = randomUUID()) =>
    call("POST", "/api/movements", { articleId, type, quantity, reason: "Test", idempotencyKey: key }, token);

  const key = randomUUID();
  assert.equal((await move("STOCK_OUT", 3, operator, key)).body.balanceAfter, 2);
  assert.equal((await move("STOCK_OUT", 3, operator, key)).body.replayed, true);
  assert.equal((await move("STOCK_OUT", 3, operator)).body.error.code, "INSUFFICIENT_STOCK");
  assert.equal((await move("STOCK_OUT", 0, operator)).body.error.code, "VALIDATION");
  assert.equal((await move("RETURN_IN", 1, operator)).body.balanceAfter, 3);
  // Entrée sans facture achat : administrateur et responsable seulement, stock de départ compris.
  assert.equal((await move("STOCK_IN", 1, operator)).body.error.code, "PERMISSION_DENIED");
  assert.equal((await call("POST", "/api/articles", { designation: "Interdit", quantity: 1 }, operator)).body.error.code, "PERMISSION_DENIED");
  assert.equal((await call("POST", "/api/articles", { designation: "Permis" }, operator)).status, 201);
  assert.equal((await move("STOCK_IN", 10, await signIn("Rym", "Responsable", "2222"))).body.balanceAfter, 13);
  assert.equal((await call("POST", "/api/movements", { articleId, type: "STOCK_OUT", serialNumbers: ["X"], reason: "x", idempotencyKey: randomUUID() })).body.error.code, "VALIDATION");

  const patch = (trackSerials: boolean) => call("PATCH", `/api/articles/${articleId}`, { designation: "Bougie", minimumQuantity: 0, trackSerials });
  assert.equal((await patch(true)).body.error.code, "INVALID_STATE");
  await move("STOCK_OUT", 13);
  assert.equal((await patch(true)).status, 200);
  assert.equal((await move("STOCK_IN", 1)).body.error.code, "VALIDATION");
  // L'ancienne sortie par quantité ne peut plus être annulée : il n'y aurait pas de n° de série.
  const last = (await call("GET", `/api/movements?articleId=${articleId}&limit=1`)).body[0];
  assert.equal((await call("POST", `/api/movements/${last.id}/reverse`, { reason: "x", idempotencyKey: randomUUID() })).body.error.code, "INVALID_STATE");
  assert.deepEqual((await call("GET", "/api/integrity")).body.issues, []);
});

test("facture achat : compter, envoyer, renvoyer à corriger, confirmer", async () => {
  const operator = await signIn("Walid", "Opérateur", "3333");
  const manager = await signIn("Hela", "Responsable", "4444");
  const part = (await call("POST", "/api/articles", { designation: "Joint", productRef: "1130-029-0500" })).body.id;
  const other = (await call("POST", "/api/articles", { designation: "Vis", barcode: "VIS-1" })).body.id;
  const saw = (await call("POST", "/api/articles", { designation: "MS 180", barcode: "MS180", trackSerials: true })).body.id;

  assert.equal((await call("POST", "/api/purchases", { number: "FA 100" }, operator)).status, 403);
  assert.equal((await call("POST", "/api/purchases", { number: "  " }, manager)).body.error.code, "VALIDATION");
  const created = await call("POST", "/api/purchases", { number: "FA 100" }, manager);
  assert.equal(created.status, 201);
  assert.match((await call("POST", "/api/purchases", { number: "fa100" })).body.error.message, /existe déjà/);
  const doc = `/api/purchases/${created.body.id}`;
  const scan = (code: string, serialForArticleId?: number, eventUuid = randomUUID()) => call("POST", `${doc}/scan`, { code, serialForArticleId, eventUuid }, operator);

  assert.equal((await call("POST", `${doc}/submit`, {}, operator)).body.error.code, "VALIDATION");
  // Code inconnu : l'article est choisi, le code est gardé, et reconnu au scan suivant.
  assert.equal((await scan("3401234567890")).body.result, "UNKNOWN_CODE");
  const picked = await call("POST", `${doc}/lines`, { articleId: part, code: "3401234567890", eventUuid: randomUUID() }, operator);
  assert.equal(picked.body.barcodeSaved, true);
  assert.equal(picked.body.line.quantity, 1);
  const uuid = randomUUID();
  assert.equal((await scan("3401234567890", undefined, uuid)).body.line.quantity, 2);
  assert.equal((await scan("3401234567890", undefined, uuid)).body.line.quantity, 2); // renvoi du même scan
  assert.equal((await scan("1130-029-0500")).body.line.quantity, 3); // la Ref° est reconnue aussi
  const second = await call("POST", `${doc}/lines`, { articleId: part, code: "AUTRE-CODE", eventUuid: randomUUID() }, operator);
  assert.equal(second.body.barcodeSaved, false);
  assert.equal(second.body.line.quantity, 4);
  await scan("VIS-1");
  assert.equal((await call("PATCH", `${doc}/lines/${other}`, { quantity: 50 }, operator)).status, 200);
  assert.equal((await call("PATCH", `${doc}/lines/${other}`, { quantity: 0 }, operator)).body.error.code, "VALIDATION");

  // Machine : le code choisit l'article, puis un n° de série par pièce.
  assert.equal((await scan("MS180")).body.result, "SERIAL_NEEDED");
  assert.equal((await scan("SN-1", saw)).body.line.quantity, 1);
  assert.equal((await scan("sn-1", saw)).body.result, "DUPLICATE_SERIAL");
  const two = (await scan("SN-2", saw)).body.line;
  assert.equal(two.quantity, 2);
  assert.equal((await call("PATCH", `/api/articles/${saw}`, { designation: "MS 180", minimumQuantity: 0, trackSerials: false })).body.error.code, "INVALID_STATE");

  assert.equal((await call("POST", `${doc}/submit`, {}, operator)).status, 200);
  assert.equal((await scan("VIS-1")).body.error.code, "INVALID_STATE");
  const sent = (await call("GET", doc)).body;
  assert.equal(sent.lineCount, 3);
  assert.equal(sent.totalQuantity, 56);
  assert.equal(sent.createdByName, "Hela");
  assert.equal(sent.submittedByName, "Walid");
  assert.equal((await call("GET", "/api/dashboard")).body.purchasesToCheck.length, 1);
  assert.equal(await stockOf(part), 0);

  const confirm = (submittedAt: string, token = admin) => call("POST", `${doc}/confirm`, { submittedAt }, token);
  assert.equal((await confirm(sent.submittedAt, manager)).status, 403);
  assert.equal((await call("POST", `${doc}/cancel`, {}, manager)).body.error.code, "INVALID_STATE");
  assert.equal((await call("POST", `${doc}/return`, { note: " " })).body.error.code, "VALIDATION");
  assert.equal((await call("POST", `${doc}/return`, { note: "Il manque une MS 180" })).status, 200);
  assert.equal((await call("GET", doc)).body.returnNote, "Il manque une MS 180");
  await call("DELETE", `${doc}/lines/${saw}/serials/${two.serials[0].id}`, undefined, operator);
  assert.equal((await scan("SN-3", saw)).body.line.quantity, 2);
  await call("DELETE", `${doc}/lines/${other}`, undefined, operator);
  await call("POST", `${doc}/submit`, {}, operator);

  // La page de l'administrateur date d'avant la correction : il doit revoir le comptage.
  assert.equal((await confirm(sent.submittedAt)).body.error.code, "INVALID_STATE");
  const again = (await call("GET", doc)).body.submittedAt;
  const session = await call("POST", "/api/inventory/sessions", {});
  assert.equal((await confirm(again)).body.error.code, "INVENTORY_IN_PROGRESS");
  await call("POST", `/api/inventory/sessions/${session.body.id}/cancel`);
  assert.deepEqual((await confirm(again)).body, { alreadyPosted: false });
  assert.deepEqual((await confirm(again)).body, { alreadyPosted: true });
  assert.deepEqual([await stockOf(part), await stockOf(other), await stockOf(saw)], [4, 0, 2]);
  const [entry] = (await call("GET", `/api/movements?articleId=${part}`)).body;
  assert.equal(entry.type, "STOCK_IN");
  assert.equal(entry.quantity, 4);
  assert.equal(entry.referenceDocument, "FA 100");
  const serials = (await call("GET", `/api/articles/${saw}`)).body.serials.map((s: any) => s.value);
  assert.deepEqual(serials, ["SN-2", "SN-3"]);
  await assert.rejects(pool.query("UPDATE purchase_lines SET quantity = 9"), /FACTURE_VERROUILLEE/);

  // Numéro libéré quand le document est annulé.
  const typo = await call("POST", "/api/purchases", { number: "FA 101" }, manager);
  assert.equal((await call("POST", `/api/purchases/${typo.body.id}/cancel`, {}, manager)).status, 200);
  assert.equal((await call("POST", "/api/purchases", { number: "FA 101" }, manager)).status, 201);
  assert.deepEqual((await call("GET", "/api/integrity")).body.issues, []);
});

test("inventaire par quantité : +1 par scan, nombre saisi, annulation du dernier, validation", async () => {
  const a = (await call("POST", "/api/articles", { designation: "Huile", barcode: "HUILE", quantity: 10 })).body.id;
  const b = (await call("POST", "/api/articles", { designation: "Graisse", productRef: "GR-9", quantity: 4 })).body.id;
  const sid = (await call("POST", "/api/inventory/sessions", {})).body.id;
  const scan = async (code: string) => (await call("POST", `/api/inventory/sessions/${sid}/scan`, { code, eventUuid: randomUUID() })).body;
  const count = async (articleId: number, quantity: number) =>
    (await call("POST", `/api/inventory/sessions/${sid}/count`, { articleId, quantity, eventUuid: randomUUID() })).body;
  const undo = async () => (await call("POST", `/api/inventory/sessions/${sid}/undo`)).body.countedQuantity;
  assert.equal((await scan("HUILE")).result, "ACCEPTED");
  assert.equal((await scan("HUILE")).countedQuantity, 2);
  assert.equal((await count(a, 12)).countedQuantity, 12);
  assert.equal(await undo(), 2);
  assert.equal(await undo(), 1);
  assert.equal((await count(a, 12)).countedQuantity, 12);
  await scan("GR-9");
  assert.equal((await count(b, 0)).countedQuantity, 0);
  // Hors ligne, un nombre saisi part en écart : il s'ajoute à ce qui a été compté entre-temps.
  const pushed = await call("POST", "/api/sync/push", {
    deviceId: "tab-q",
    operations: [{ opId: randomUUID(), type: "inventory.count", data: { sessionId: sid, articleId: a, delta: 3, eventUuid: randomUUID() } }],
  });
  assert.equal(pushed.body.results[0].result.countedQuantity, 15);
  await call("POST", `/api/inventory/sessions/${sid}/finish`);
  assert.equal((await call("POST", `/api/inventory/sessions/${sid}/post`, {})).body.adjustments, 2);
  assert.deepEqual([await stockOf(a), await stockOf(b)], [15, 0]);
  assert.deepEqual((await call("GET", "/api/integrity")).body.issues, []);
});

test("code-barres : créé pour un seul article, puis remplacé par celui de la boîte", async () => {
  const create = async (body: object = {}) => (await call("POST", "/api/articles", { designation: "Lanceur", ...body })).body.id;
  const [a, b, other] = [await create(), await create({ serialNumbers: ["LAN-1"] }), await create({ barcode: "4006381333931" })];
  const get = async (id: number) => (await call("GET", `/api/articles/${id}`)).body;

  assert.equal((await call("PUT", `/api/articles/${a}/barcode`, { value: "X-1" })).status, 404);
  const created = await call("POST", `/api/articles/${a}/barcode/generate`);
  assert.equal(created.status, 201);
  assert.match(created.body.code, /^20\d{11}$/);
  const before = await get(a);
  assert.equal(before.barcode, created.body.code);
  assert.equal((await get(b)).barcode, null);
  assert.equal((await call("POST", `/api/articles/${a}/barcode/generate`)).body.error.code, "INVALID_STATE");

  const replace = (value: string) => call("PUT", `/api/articles/${a}/barcode`, { value });
  assert.match((await replace("4006381333931")).body.error.message, /déjà associé/);
  assert.match((await replace("lan-1")).body.error.message, /n° de série/);
  assert.equal((await get(other)).barcode, "4006381333931");
  assert.equal((await replace(created.body.code)).status, 200);
  assert.equal((await replace("5901234123457")).status, 200);
  const after = await get(a);
  assert.deepEqual([after.barcode, after.barcodeId], ["5901234123457", before.barcodeId]);
  const lookup = async (code: string) => (await call("GET", `/api/lookup?code=${code}`)).body.status;
  assert.deepEqual([await lookup("5901234123457"), await lookup(created.body.code)], ["FOUND", "UNKNOWN"]);
  const pulled = (await call("GET", "/api/sync/pull?since=0")).body.changes.barcodes.find((x: any) => x.article_id === a);
  assert.equal(pulled.raw_value, "5901234123457");
});

test("la base refuse elle-même de modifier ou supprimer le registre", async () => {
  await assert.rejects(pool.query("UPDATE stock_movements SET quantity = 5"), /MOUVEMENT_IMMUABLE/);
  await assert.rejects(pool.query("DELETE FROM stock_movements"), /MOUVEMENT_IMMUABLE/);
  await assert.rejects(pool.query("DELETE FROM articles"), /ARCHIVER_AU_LIEU_DE_SUPPRIMER/);
  await assert.rejects(pool.query("UPDATE articles SET reference = 'X'"), /REFERENCE_IMMUABLE/);
});

test("inventaire : bloque les mouvements, compte par n° de série, validation atomique", async () => {
  const art = await call("POST", "/api/articles", { designation: "Chaîne 3/8", minimumQuantity: 0, barcode: "CH-38", serialNumbers: ["C1", "C2", "C3"] });
  const start = await call("POST", "/api/inventory/sessions", { notes: "Annuel" });
  assert.equal(start.status, 201);
  const sid = start.body.id;
  assert.match((await call("GET", `/api/inventory/sessions/${sid}`)).body.reference, /^INV-\d{5}$/);
  assert.equal((await call("POST", "/api/inventory/sessions", {})).body.error.code, "INVALID_STATE");

  const blocked = await call("POST", "/api/movements", { articleId: art.body.id, type: "STOCK_IN", serialNumbers: ["C9"], idempotencyKey: randomUUID() });
  assert.equal(blocked.body.error.code, "INVENTORY_IN_PROGRESS");

  const scan = (code: string, currentArticleId?: number) =>
    call("POST", `/api/inventory/sessions/${sid}/scan`, { code, currentArticleId, eventUuid: randomUUID() });
  const sel = await scan("CH-38");
  assert.equal(sel.body.result, "ARTICLE_SELECTED");
  assert.equal((await scan("C1", art.body.id)).body.result, "ACCEPTED");
  assert.equal((await scan("C1", art.body.id)).body.result, "DUPLICATE_SERIAL");
  assert.equal((await scan("C2", art.body.id)).body.countedQuantity, 2);
  assert.equal((await scan("INCONNU", art.body.id)).body.result, "UNKNOWN_CODE");
  const undo = await call("POST", `/api/inventory/sessions/${sid}/undo`);
  assert.equal(undo.body.result, "UNDO");
  assert.equal(undo.body.countedQuantity, 1);

  assert.equal((await call("POST", `/api/inventory/sessions/${sid}/post`, {})).body.error.code, "INVALID_STATE");
  await call("POST", `/api/inventory/sessions/${sid}/finish`);
  const posted = await call("POST", `/api/inventory/sessions/${sid}/post`, { includeUncountedAsZero: false });
  assert.equal(posted.body.adjustments, 2); // C2 (annulé) et C3 non retrouvés
  assert.equal((await call("POST", `/api/inventory/sessions/${sid}/post`, {})).body.alreadyPosted, true);
  assert.equal((await call("GET", `/api/articles/${art.body.id}`)).body.currentQuantity, 1);
  assert.deepEqual((await call("GET", "/api/integrity")).body.issues, []);
});

test("site web : totaux des inventaires et limite de la liste des articles, seulement sur demande", async () => {
  const plain = (await call("GET", "/api/inventory/sessions")).body;
  assert.equal("counts" in plain[0], false);
  const [last] = (await call("GET", "/api/inventory/sessions?counts=true")).body;
  const lines = (await call("GET", `/api/inventory/sessions/${last.id}/lines`)).body;
  // Seule la chaîne a été comptée (1 sur 3) ; les articles pas comptés gardent leur stock : pas d'écart.
  assert.deepEqual(last.counts, { articles: lines.length, counted: 1, differences: 1 });

  const start = await call("POST", "/api/inventory/sessions", {});
  await call("POST", `/api/inventory/sessions/${start.body.id}/cancel`);
  const cancelled = (await call("GET", "/api/inventory/sessions?counts=true")).body.find((s: any) => s.id === start.body.id);
  assert.deepEqual(cancelled.counts, { articles: lines.length, counted: 0, differences: 0 });

  const all = (await call("GET", "/api/articles")).body;
  assert.ok(all.length > 1);
  assert.deepEqual((await call("GET", "/api/articles?limit=1")).body, all.slice(0, 1));
  assert.ok((await call("GET", "/api/articles?limit=0")).status >= 400);
});

test("synchronisation : identifiants temporaires remplacés par le serveur, renvoi sans doublon", async () => {
  const ops = {
    deviceId: "tablette-1",
    operations: [
      { opId: randomUUID(), type: "article.create", tempId: "tmp:a1", data: { designation: "Créé hors ligne", serialNumbers: ["HL-1", "HL-2"] } },
      { opId: randomUUID(), type: "movement.record", data: { articleId: "tmp:a1", movementType: "STOCK_OUT", serialNumbers: ["HL-1"], reason: "Atelier", idempotencyKey: randomUUID() } },
      { opId: randomUUID(), type: "movement.record", data: { articleId: "tmp:a1", movementType: "STOCK_OUT", serialNumbers: ["HL-1"], reason: "Doublon", idempotencyKey: randomUUID() } },
      { opId: randomUUID(), type: "movement.record", data: { articleId: "tmp:inconnu", movementType: "STOCK_IN", serialNumbers: ["Z"], idempotencyKey: randomUUID() } },
    ],
  };
  const first = await call("POST", "/api/sync/push", ops);
  assert.equal(first.status, 200);
  const [create, move, dup, orphan] = first.body.results;
  assert.equal(create.status, "APPLIED");
  assert.match(create.mapping.reference, /^ART-\d{6}$/);
  assert.equal(move.status, "APPLIED");
  assert.equal(dup.status, "REJECTED");
  assert.equal(dup.error.code, "SERIAL_STATE");
  assert.equal(orphan.error.code, "DEPENDENCY_FAILED");

  const second = await call("POST", "/api/sync/push", ops);
  assert.equal(second.body.results[0].status, "DUPLICATE");
  assert.equal(second.body.results[0].mapping.id, create.mapping.id);
  assert.equal(second.body.results[1].status, "DUPLICATE");
  assert.equal((await call("GET", `/api/articles/${create.mapping.id}`)).body.currentQuantity, 1);

  const all = await call("GET", "/api/sync/pull?since=0");
  assert.ok(all.body.changes.articles.some((a: any) => a.id === create.mapping.id));
  const paged = await call("GET", "/api/sync/pull?since=0&limit=2");
  assert.equal(paged.body.hasMore, true);
  const none = await call("GET", `/api/sync/pull?since=${all.body.cursor}`);
  assert.equal(Object.values(none.body.changes).flat().length, 0);
});

test("empreinte PIN identique à l'application Android (PBKDF2WithHmacSHA256, vecteur calculé en Java)", async () => {
  const { PinHasher } = await import("../src/domain/pin.js");
  assert.equal(PinHasher.hash("1234", "AAECAwQFBgcICQoLDA0ODw=="), "keoFm64DM6KWn8jM18d4Ud2kP1rblrruokamJM30iew=");
});

test("un compte désactivé perd l'accès immédiatement, et pull n'expose aucune empreinte PIN", async () => {
  const roles = await call("GET", "/api/roles");
  const operator = roles.body.find((r: any) => r.name === "Opérateur");
  const u = await call("POST", "/api/users", { displayName: "Lina", roleId: operator.id, pin: "2468" });
  const token = (await call("POST", "/api/auth/login", { userId: u.body.id, pin: "2468" }, "")).body.token;
  assert.equal((await call("GET", "/api/articles", undefined, token)).status, 200);
  await call("PATCH", `/api/users/${u.body.id}`, { displayName: "Lina", roleId: operator.id, isActive: false });
  assert.equal((await call("GET", "/api/articles", undefined, token)).status, 401);
  assert.equal((await call("GET", "/api/sync/pull?since=0", undefined, token)).status, 401);

  const pulled = await call("GET", "/api/sync/pull?since=0");
  assert.ok(pulled.body.changes.users.length > 0);
  for (const user of pulled.body.changes.users) {
    assert.equal(user.pin_hash, undefined);
    assert.equal(user.pin_salt, undefined);
  }
});

test("compte hors ligne partagé : utilisable seulement pour la synchronisation, droits de base, seul PIN envoyé", async () => {
  const usersList = await call("GET", "/api/users");
  const offline = usersList.body.find((u: any) => u.isOfflineAccount);
  assert.ok(offline, "compte hors ligne créé au démarrage");
  assert.ok(!(await call("GET", "/api/auth/users", undefined, "")).body.some((u: any) => u.id === offline.id));

  // Sans PIN : mode hors ligne indisponible.
  assert.equal((await call("POST", "/api/auth/login", { userId: offline.id, pin: "9999", purpose: "offline-sync" }, "")).body.error.code, "NO_PIN");
  assert.equal((await call("GET", "/api/sync/pull?since=0")).body.offlineAccount.enabled, false);
  await call("POST", `/api/users/${offline.id}/pin`, { pin: "9999" });
  const pulled = (await call("GET", "/api/sync/pull?since=0")).body;
  assert.equal(pulled.offlineAccount.enabled, true);
  assert.ok(pulled.offlineAccount.pinHash);
  assert.deepEqual(pulled.offlineAccount.permissions.sort(), ["INVENTORY_COUNT", "MANAGE_ARTICLES", "STOCK_MOVEMENT"]);

  // Refusé pour utiliser l'application en ligne ; un compte normal ne peut pas prendre le jeton hors ligne.
  assert.equal((await call("POST", "/api/auth/login", { userId: offline.id, pin: "9999" }, "")).body.error.code, "OFFLINE_ONLY");
  assert.equal((await call("POST", "/api/auth/login", { userId: 1, pin: "1234", purpose: "offline-sync" }, "")).body.error.code, "OFFLINE_ONLY");

  const sync = await call("POST", "/api/auth/login", { userId: offline.id, pin: "9999", purpose: "offline-sync", deviceId: "tab-2" }, "");
  assert.equal(sync.status, 200);
  const t = sync.body.token;
  assert.equal((await tablet("GET", "/api/articles", undefined, t)).body.error.code, "OFFLINE_ONLY");
  assert.equal((await tablet("POST", "/api/inventory/sessions", {}, t)).status, 403);

  const pushed = await call("POST", "/api/sync/push", {
    deviceId: "tab-2",
    operations: [
      { opId: randomUUID(), type: "article.create", tempId: "tmp:x", data: { designation: "Ajout hors ligne" } },
      { opId: randomUUID(), type: "article.create", tempId: "tmp:y", data: { designation: "Avec stock", quantity: 2 } },
      { opId: randomUUID(), type: "movement.record", data: { articleId: "tmp:x", movementType: "STOCK_IN", quantity: 2, idempotencyKey: randomUUID() } },
      { opId: randomUUID(), type: "movement.record", data: { articleId: "tmp:x", movementType: "RETURN_IN", quantity: 1, reason: "Correction", idempotencyKey: randomUUID() } },
    ],
  }, t);
  // Une entrée sans facture achat (stock de départ compris) demande un compte administrateur ou responsable.
  assert.deepEqual(pushed.body.results.map((r: any) => r.error?.code ?? r.status), ["APPLIED", "PERMISSION_DENIED", "PERMISSION_DENIED", "APPLIED"]);
  const id = pushed.body.idMap["tmp:x"];
  const history = await call("GET", `/api/movements?articleId=${id}`);
  assert.equal(history.body.length, 1);
  assert.ok(history.body.every((m: any) => m.actorName === offline.displayName));

  // Rôle et compte verrouillés.
  const roles = await call("GET", "/api/roles");
  const offlineRole = roles.body.find((r: any) => r.isOffline);
  assert.equal((await call("PATCH", `/api/roles/${offlineRole.id}`, { name: "X", permissions: [] })).body.error.code, "INVALID_STATE");
  assert.equal((await call("DELETE", `/api/roles/${offlineRole.id}`)).body.error.code, "INVALID_STATE");
  assert.equal((await call("POST", "/api/users", { displayName: "Intrus", roleId: offlineRole.id, pin: "1111" })).body.error.code, "INVALID_STATE");

  // Désactivé : plus d'empreinte envoyée.
  await call("PATCH", `/api/users/${offline.id}`, { displayName: offline.displayName, roleId: offlineRole.id, isActive: false });
  const after = (await call("GET", "/api/sync/pull?since=0")).body.offlineAccount;
  assert.equal(after.enabled, false);
  assert.equal(after.pinHash, null);
});

test("sync-key : canal chiffré obligatoire pour les tablettes, mauvaise clé et rejeu refusés", async () => {
  // Synchronisation en clair : refusée.
  const plain = await app.inject({ method: "GET", url: "/api/sync/pull?since=0", headers: { authorization: `Bearer ${admin}` } });
  assert.equal(plain.statusCode, 403);
  assert.equal(JSON.parse(plain.body).error.code, "TABLET_CHANNEL_REQUIRED");

  // Par le canal : la réponse est chiffrée, et lisible seulement avec la clé.
  const ok = await tablet("GET", "/api/sync/pull?since=0&limit=1");
  assert.equal(ok.status, 200);
  assert.ok(Array.isArray(ok.body.articles) || typeof ok.body.cursor === "number");

  // Mauvaise clé : rien n'est exécuté.
  const wrong = crypto.formatSyncKey(crypto.generateSyncKey());
  const bad = await tablet("GET", "/api/articles", undefined, admin, wrong);
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error.code, "SYNC_KEY_INVALID");

  // Même message renvoyé deux fois : refusé.
  const id = randomUUID();
  assert.equal((await tablet("GET", "/api/meta", undefined, null, syncKeyText, id)).status, 200);
  const replay = await tablet("GET", "/api/meta", undefined, null, syncKeyText, id);
  assert.equal(replay.status, 409);
  assert.equal(replay.body.error.code, "REPLAY");

  // Le canal ne peut pas s'appeler lui-même.
  assert.equal((await tablet("POST", "/api/tablet", {})).status, 422);
});

test("sync-key : jeton de tablette inutilisable en clair, connexion par le canal", async () => {
  const login = await tablet("POST", "/api/auth/login", { userId: 1, pin: "1234" }, null);
  assert.equal(login.status, 200);
  const tabletToken = login.body.token;
  assert.equal((await tablet("GET", "/api/articles", undefined, tabletToken)).status, 200);
  const plain = await call("GET", "/api/articles", undefined, tabletToken);
  assert.equal(plain.status, 401);
  assert.equal(plain.body.error.code, "TABLET_CHANNEL_REQUIRED");
  // Connexion hors ligne en clair : refusée.
  const offline = await app.inject({ method: "POST", url: "/api/auth/login", payload: { userId: 1, pin: "1234", purpose: "offline-sync" } });
  assert.equal(JSON.parse(offline.body).error.code, "TABLET_CHANNEL_REQUIRED");
});

test("sync-key : réservée à l'administrateur, une nouvelle clé révoque l'ancienne immédiatement", async () => {
  const roles = await call("GET", "/api/roles");
  const operator = roles.body.find((r: any) => r.name === "Opérateur");
  const created = await call("POST", "/api/users", { displayName: "Nour", roleId: operator.id, pin: "2468" });
  assert.equal(created.status, 201);
  const login = await call("POST", "/api/auth/login", { userId: created.body.id, pin: "2468" }, "");
  assert.ok(login.body.token);
  assert.equal((await call("POST", "/api/sync-key/regenerate", undefined, login.body.token)).status, 403);
  assert.equal((await call("GET", "/api/sync-key", undefined, login.body.token)).status, 403);

  const before = await call("GET", "/api/sync-key");
  assert.equal(before.body.configured, true);
  assert.equal(before.body.keyId, crypto.keyIdOf(crypto.parseSyncKey(syncKeyText)));
  assert.equal(JSON.stringify(before.body).includes(syncKeyText), false);
  assert.ok(before.body.devices.some((d: any) => d.deviceId === "tab-test" && d.usesCurrentKey));

  const old = syncKeyText;
  const next = await call("POST", "/api/sync-key/regenerate");
  assert.match(next.body.key, /^SK1(-[A-Z2-7]{4}){13}$/);
  assert.equal((await tablet("GET", "/api/meta", undefined, null, old)).body.error.code, "SYNC_KEY_INVALID");
  syncKeyText = next.body.key;
  assert.equal((await tablet("GET", "/api/meta", undefined, null)).status, 200);
  const after = await call("GET", "/api/sync-key");
  assert.equal(after.body.keyId, crypto.keyIdOf(crypto.parseSyncKey(syncKeyText)));
});
