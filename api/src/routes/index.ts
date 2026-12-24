import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { pool } from "../db/pool.js";
import { MOVEMENT_TYPES, MovementTypes, SessionStatusLabels, type MovementType } from "../domain/model.js";
import * as articles from "../services/articles.js";
import * as categories from "../services/categories.js";
import * as inventory from "../services/inventory.js";
import * as ledger from "../services/ledger.js";
import * as purchases from "../services/purchases.js";
import * as sync from "../services/sync.js";
import * as syncKey from "../services/syncKey.js";
import { registerTabletChannel } from "./tablet.js";
import * as users from "../services/users.js";

/**
 * API REST, préfixe /api. Même contrat pour le site web et l'application Android :
 * authentification par jeton (Authorization: Bearer …) obtenu avec le code PIN.
 * Toutes les règles métier et tous les droits sont vérifiés ici, côté serveur.
 */

const id = z.coerce.number().int().positive();
const params = (req: FastifyRequest) => z.object({ id }).parse(req.params);
const optionalId = z.coerce.number().int().positive().optional();
const bool = z.union([z.boolean(), z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1")]);

export async function registerRoutes(app: FastifyInstance) {
  // ------------------------------------------------------------ Public
  app.get("/api/health", async () => {
    await pool.query("SELECT 1");
    return { status: "ok", time: new Date().toISOString() };
  });

  /** Libellés partagés (types de mouvement, statuts) : l'interface n'a pas à les recopier. */
  app.get("/api/meta", async () => ({
    movementTypes: MOVEMENT_TYPES.map((key) => ({ key, ...MovementTypes[key] })),
    sessionStatuses: Object.entries(SessionStatusLabels).map(([key, label]) => ({ key, label })),
    ...users.permissionCatalog(),
  }));

  /** Écran de connexion : « touchez votre nom ». */
  app.get("/api/auth/users", async () => users.loginDirectory());

  app.post("/api/auth/login", async (req, reply) => {
    const body = z
      .object({
        userId: id,
        pin: z.string(),
        deviceId: z.string().max(100).optional(),
        // « offline-sync » : la tablette envoie ce qui a été fait avec le compte hors ligne.
        purpose: z.enum(["app", "offline-sync"]).default("app"),
      })
      .parse(req.body);
    if (body.purpose === "offline-sync" && !req.viaTablet) {
      return reply.code(403).send({
        error: { code: "TABLET_CHANNEL_REQUIRED", message: "Réservé aux tablettes : passez par le canal chiffré (clé de synchronisation)." },
      });
    }
    const deviceId = body.deviceId ?? (req.viaTablet ? (req.headers["x-stihl-device-id"] as string | undefined) : undefined);
    const channel = req.viaTablet ? ({ ch: "tablet" } as const) : {};
    const result = await users.login(body.userId, body.pin, body.purpose);
    if (result.status !== "SUCCESS") {
      const messages = {
        WRONG_PIN: "Code PIN incorrect.",
        LOCKED: "Trop de codes faux : compte bloqué 30 secondes.",
        DISABLED: "Ce compte est désactivé.",
        NO_PIN: "Aucun code PIN défini pour ce compte : demandez à l'administrateur.",
        OFFLINE_ONLY:
          body.purpose === "app"
            ? "Le compte hors ligne sert seulement sans connexion : connectez-vous avec votre compte."
            : "Seul le compte hors ligne peut envoyer une synchronisation hors ligne.",
      } as const;
      return reply.code(401).send({ error: { code: result.status, message: messages[result.status], details: result } });
    }
    if (body.purpose === "offline-sync") {
      const token = await reply.jwtSign({ sub: String(result.userId), deviceId, scope: "offline-sync", ...channel }, { expiresIn: "15m" });
      return { token, scope: "offline-sync" };
    }
    const token = await reply.jwtSign({ sub: String(result.userId), deviceId, ...channel });
    return { token, user: await users.me(result.userId) };
  });

  // ------------------------------------------------------------ Tablettes (canal chiffré)
  await registerTabletChannel(app);

  // ------------------------------------------------------------ Authentifié
  app.register(async (api) => {
    api.addHook("preHandler", api.authenticate);

    api.get("/api/auth/me", async (req) => users.me(req.userId));
    api.post("/api/auth/change-pin", async (req) => {
      const body = z.object({ currentPin: z.string().nullable().optional(), newPin: z.string() }).parse(req.body);
      await users.changeOwnPin(req.userId, body.currentPin, body.newPin);
      return users.me(req.userId);
    });

    // ---- Utilisateurs et rôles (administrateur)
    api.get("/api/users", async (req) => users.listUsers(req.userId));
    api.post("/api/users", async (req, reply) => {
      const body = z.object({ displayName: z.string(), roleId: id, pin: z.string() }).parse(req.body);
      reply.code(201);
      return { id: await users.createUser(req.userId, body) };
    });
    api.patch("/api/users/:id", async (req) => {
      const body = z.object({ displayName: z.string(), roleId: id, isActive: z.boolean() }).parse(req.body);
      await users.updateUser(req.userId, params(req).id, body);
      return { ok: true };
    });
    api.post("/api/users/:id/pin", async (req) => {
      const body = z.object({ pin: z.string() }).parse(req.body);
      await users.setUserPin(req.userId, params(req).id, body.pin);
      return { ok: true };
    });

    api.get("/api/roles", async () => users.listRoles());
    const roleBody = z.object({ name: z.string(), permissions: z.array(z.string()) });
    api.post("/api/roles", async (req, reply) => {
      reply.code(201);
      return { id: await users.createRole(req.userId, roleBody.parse(req.body)) };
    });
    api.patch("/api/roles/:id", async (req) => {
      await users.updateRole(req.userId, params(req).id, roleBody.parse(req.body));
      return { ok: true };
    });
    api.delete("/api/roles/:id", async (req) => {
      await users.deleteRole(req.userId, params(req).id);
      return { ok: true };
    });

    // ---- Catégories
    api.get("/api/categories", async (req) => {
      const q = z.object({ includeInactive: bool.optional() }).parse(req.query);
      return categories.listCategories(q.includeInactive ?? true);
    });
    api.post("/api/categories", async (req, reply) => {
      const body = z.object({ name: z.string() }).parse(req.body);
      reply.code(201);
      return { id: await categories.createCategory(req.userId, body.name) };
    });
    api.patch("/api/categories/:id", async (req) => {
      const body = z.object({ name: z.string().optional(), isActive: z.boolean().optional() }).parse(req.body);
      await categories.updateCategory(req.userId, params(req).id, body);
      return { ok: true };
    });

    // ---- Articles
    api.get("/api/articles", async (req) => {
      const q = z
        .object({
          q: z.string().optional(),
          includeArchived: bool.optional(),
          categoryId: optionalId,
          limit: z.coerce.number().int().min(1).max(10_000).optional(),
        })
        .parse(req.query);
      return articles.listArticles(q);
    });
    api.get("/api/articles/:id", async (req) => articles.getArticle(params(req).id));
    api.post("/api/articles", async (req, reply) => {
      const body = z
        .object({
          designation: z.string(),
          productRef: z.string().nullable().optional(),
          categoryId: id.nullable().optional(),
          minimumQuantity: z.number().int().default(0),
          barcode: z.string().nullable().optional(),
          trackSerials: z.boolean().optional(),
          quantity: z.number().int().optional(),
          serialNumbers: z.array(z.string()).default([]),
          clientUuid: z.string().uuid().optional(),
        })
        .parse(req.body);
      const created = await articles.createArticle(req.userId, body);
      reply.code(created.replayed ? 200 : 201);
      return created;
    });
    api.patch("/api/articles/:id", async (req) => {
      const body = z
        .object({
          designation: z.string(),
          // Absente (tablette actuelle) : la Ref° enregistrée est gardée.
          productRef: z.string().nullable().optional(),
          categoryId: id.nullable().optional(),
          minimumQuantity: z.number().int(),
          trackSerials: z.boolean().optional(),
        })
        .parse(req.body);
      await articles.updateArticle(req.userId, params(req).id, body);
      return { ok: true };
    });
    api.post("/api/articles/:id/archive", async (req) => {
      const body = z.object({ archived: z.boolean() }).parse(req.body);
      await articles.setArchived(req.userId, params(req).id, body.archived);
      return { ok: true };
    });
    api.post("/api/articles/:id/barcode", async (req, reply) => {
      const body = z.object({ value: z.string() }).parse(req.body);
      reply.code(201);
      return { id: await articles.addBarcode(req.userId, params(req).id, body.value) };
    });
    api.put("/api/articles/:id/barcode", async (req) => {
      const body = z.object({ value: z.string() }).parse(req.body);
      return { id: await articles.replaceBarcode(req.userId, params(req).id, body.value) };
    });
    api.post("/api/articles/:id/barcode/generate", async (req, reply) => {
      reply.code(201);
      return { code: await articles.generateBarcode(req.userId, params(req).id) };
    });
    api.delete("/api/barcodes/:id", async (req) => {
      await articles.removeBarcode(req.userId, params(req).id);
      return { ok: true };
    });
    api.post("/api/barcodes/generate", async (req) => articles.generateMissingBarcodes(req.userId));
    api.get("/api/lookup", async (req) => articles.lookup(z.object({ code: z.string() }).parse(req.query).code));
    api.get("/api/alerts", async () => articles.alerts());

    // ---- Mouvements
    api.get("/api/movements", async (req) => {
      const q = z
        .object({
          articleId: optionalId,
          type: z.enum(MOVEMENT_TYPES as [MovementType, ...MovementType[]]).optional(),
          userId: optionalId,
          from: z.string().datetime({ offset: true }).optional(),
          to: z.string().datetime({ offset: true }).optional(),
          limit: z.coerce.number().int().optional(),
        })
        .parse(req.query);
      return ledger.history(q);
    });
    api.post("/api/movements", async (req, reply) => {
      const body = z
        .object({
          articleId: id,
          type: z.enum(MOVEMENT_TYPES as [MovementType, ...MovementType[]]),
          quantity: z.number().int().nullable().optional(),
          serialNumbers: z.array(z.string()).default([]),
          reason: z.string().nullable().optional(),
          referenceDocument: z.string().nullable().optional(),
          idempotencyKey: z.string().min(8),
        })
        .parse(req.body);
      const result = await ledger.recordMovement(req.userId, { ...body, deviceId: req.user.deviceId });
      reply.code(result.replayed ? 200 : 201);
      return result;
    });
    api.post("/api/movements/:id/reverse", async (req, reply) => {
      const body = z.object({ reason: z.string().nullable().optional(), idempotencyKey: z.string().min(8) }).parse(req.body);
      reply.code(201);
      return { id: await ledger.reverseMovement(req.userId, params(req).id, body.reason, body.idempotencyKey) };
    });

    // ---- Factures achat (entrées en stock comptées sur la tablette)
    api.get("/api/purchases", async (req) => {
      const q = z.object({ status: z.enum(["COUNTING", "SUBMITTED", "POSTED", "CANCELLED"]).optional() }).parse(req.query);
      return purchases.listDocuments(q.status);
    });
    api.post("/api/purchases", async (req, reply) => {
      const body = z.object({ number: z.string() }).parse(req.body);
      reply.code(201);
      return { id: await purchases.createDocument(req.userId, body.number) };
    });
    api.get("/api/purchases/:id", async (req) => purchases.getDocument(params(req).id));
    api.post("/api/purchases/:id/scan", async (req) => {
      const body = z
        .object({ code: z.string(), serialForArticleId: id.nullable().optional(), eventUuid: z.string().uuid() })
        .parse(req.body);
      return purchases.scan(req.userId, params(req).id, { ...body, deviceId: req.user.deviceId });
    });
    api.post("/api/purchases/:id/lines", async (req) => {
      const body = z.object({ articleId: id, code: z.string().nullable().optional(), eventUuid: z.string().uuid() }).parse(req.body);
      return purchases.addArticle(req.userId, params(req).id, { ...body, deviceId: req.user.deviceId });
    });
    const lineParams = (req: FastifyRequest) => z.object({ id, articleId: id }).parse(req.params);
    api.patch("/api/purchases/:id/lines/:articleId", async (req) => {
      const p = lineParams(req);
      const body = z.object({ quantity: z.number().int() }).parse(req.body);
      await purchases.setQuantity(req.userId, p.id, p.articleId, body.quantity);
      return { ok: true };
    });
    api.delete("/api/purchases/:id/lines/:articleId", async (req) => {
      const p = lineParams(req);
      await purchases.removeLine(req.userId, p.id, p.articleId);
      return { ok: true };
    });
    api.delete("/api/purchases/:id/lines/:articleId/serials/:serialId", async (req) => {
      const p = z.object({ id, articleId: id, serialId: id }).parse(req.params);
      await purchases.removeSerial(req.userId, p.id, p.articleId, p.serialId);
      return { ok: true };
    });
    api.post("/api/purchases/:id/submit", async (req) => {
      await purchases.submit(req.userId, params(req).id);
      return { ok: true };
    });
    api.post("/api/purchases/:id/return", async (req) => {
      const body = z.object({ note: z.string().nullable().optional() }).parse(req.body ?? {});
      await purchases.sendBack(req.userId, params(req).id, body.note);
      return { ok: true };
    });
    api.post("/api/purchases/:id/confirm", async (req) => {
      const body = z.object({ submittedAt: z.string().datetime({ offset: true }) }).parse(req.body);
      return purchases.confirm(req.userId, params(req).id, body.submittedAt);
    });
    api.post("/api/purchases/:id/cancel", async (req) => {
      await purchases.cancel(req.userId, params(req).id);
      return { ok: true };
    });

    // ---- Tableau de bord
    api.get("/api/dashboard", async () => {
      const [metrics, activeSession, alertList, recent, purchasesToCheck] = await Promise.all([
        articles.metrics(),
        inventory.activeSession(),
        articles.alerts(),
        ledger.history({ limit: 8 }),
        purchases.listDocuments("SUBMITTED"),
      ]);
      return { metrics, activeSession, alerts: alertList, recent, purchasesToCheck };
    });
    api.get("/api/integrity", async () => ({ issues: await ledger.reconcile() }));

    // ---- Inventaire
    api.get("/api/inventory/sessions", async (req) => {
      const q = z.object({ counts: bool.optional() }).parse(req.query);
      return q.counts ? inventory.listSessionsWithCounts() : inventory.listSessions();
    });
    api.get("/api/inventory/active", async () => ({ session: await inventory.activeSession() }));
    api.post("/api/inventory/sessions", async (req, reply) => {
      const body = z.object({ notes: z.string().nullable().optional() }).parse(req.body ?? {});
      reply.code(201);
      return { id: await inventory.startSession(req.userId, body.notes) };
    });
    api.get("/api/inventory/sessions/:id", async (req) => inventory.getSession(params(req).id));
    api.get("/api/inventory/sessions/:id/lines", async (req) => inventory.sessionLines(params(req).id));
    api.post("/api/inventory/sessions/:id/scan", async (req) => {
      const body = z
        .object({ code: z.string(), currentArticleId: id.nullable().optional(), eventUuid: z.string().uuid() })
        .parse(req.body);
      return inventory.scan(req.userId, params(req).id, { ...body, deviceId: req.user.deviceId });
    });
    // Nombre saisi à la main (article compté par quantité).
    api.post("/api/inventory/sessions/:id/count", async (req) => {
      const body = z.object({ articleId: id, quantity: z.number().int(), eventUuid: z.string().uuid() }).parse(req.body);
      return inventory.setCount(req.userId, params(req).id, { ...body, deviceId: req.user.deviceId });
    });
    api.post("/api/inventory/sessions/:id/undo", async (req) => inventory.undoLastScan(req.userId, params(req).id));
    api.post("/api/inventory/sessions/:id/finish", async (req) => {
      await inventory.finishCounting(req.userId, params(req).id);
      return { ok: true };
    });
    api.post("/api/inventory/sessions/:id/resume", async (req) => {
      await inventory.resumeCounting(req.userId, params(req).id);
      return { ok: true };
    });
    api.post("/api/inventory/sessions/:id/cancel", async (req) => {
      await inventory.cancelSession(req.userId, params(req).id);
      return { ok: true };
    });
    api.post("/api/inventory/sessions/:id/post", async (req) => {
      const body = z.object({ includeUncountedAsZero: z.boolean().default(false) }).parse(req.body ?? {});
      return inventory.postSession(req.userId, params(req).id, body.includeUncountedAsZero);
    });

    // ---- Clé de synchronisation des tablettes (administrateur, site web)
    api.get("/api/sync-key", async (req) => syncKey.status(req.userId));
    api.post("/api/sync-key/regenerate", async (req, reply) => {
      reply.code(201);
      return syncKey.regenerate(req.userId);
    });

    // ---- Synchronisation (application Android, mode hors ligne de secours)
    api.post("/api/sync/push", async (req) => sync.push(req.userId, sync.SyncPushBody.parse(req.body)));
    api.get("/api/sync/pull", async (req) => {
      const q = z.object({ since: z.coerce.number().int().min(0).default(0), limit: z.coerce.number().int().min(1).max(5000).optional() }).parse(req.query);
      return sync.pull(q.since, q.limit);
    });
  });

  app.setNotFoundHandler((req, reply) => {
    reply.code(404).send({ error: { code: "NOT_FOUND", message: `Route inconnue : ${req.method} ${req.url}` } });
  });
}

