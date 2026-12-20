import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { config } from "./config.js";
import { migrate } from "./db/migrate.js";
import { pool } from "./db/pool.js";
import { DomainError } from "./domain/errors.js";
import { registerRoutes } from "./routes/index.js";
import { ensureDefaults } from "./services/users.js";

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: { sub: string; deviceId?: string };
    user: { sub: string; deviceId?: string };
  }
}
declare module "fastify" {
  interface FastifyRequest {
    userId: number;
  }
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

/** Codes levés par les déclencheurs PostgreSQL (dernier rempart si une règle était contournée). */
const INTEGRITY_MESSAGES: Record<string, string> = {
  ARCHIVER_AU_LIEU_DE_SUPPRIMER: "Un article ne se supprime pas : archivez-le.",
  REFERENCE_IMMUABLE: "La référence d'un article ne se modifie pas.",
  QUANTITE_INITIALE_IMMUABLE: "La quantité initiale d'un article ne se modifie pas.",
  MOUVEMENT_IMMUABLE: "Un mouvement enregistré ne se modifie pas : contrepassez-le.",
  SCAN_IMMUABLE: "Un scan d'inventaire enregistré ne se modifie pas.",
  SESSION_VERROUILLEE: "Cet inventaire est clôturé : il n'est plus modifiable.",
  DESACTIVER_AU_LIEU_DE_SUPPRIMER: "Cet élément ne se supprime pas : désactivez-le.",
};

export async function buildServer() {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" }, trustProxy: true });

  await app.register(cors, { origin: config.corsOrigins.length ? config.corsOrigins : true });
  await app.register(jwt, { secret: config.jwtSecret, sign: { expiresIn: config.tokenTtl } });

  app.decorateRequest("userId", 0);
  app.decorate("authenticate", async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      await request.jwtVerify();
    } catch {
      return reply.code(401).send({ error: { code: "UNAUTHENTICATED", message: "Session expirée : reconnectez-vous." } });
    }
    // Un compte désactivé perd l'accès tout de suite, même avec un jeton encore valide.
    const { rows } = await pool.query("SELECT is_active FROM users WHERE id = $1", [Number(request.user.sub)]);
    if (!rows[0]?.is_active) {
      return reply.code(401).send({ error: { code: "UNAUTHENTICATED", message: "Compte désactivé : reconnectez-vous." } });
    }
    request.userId = Number(request.user.sub);
  });

  app.setErrorHandler((error: any, request, reply) => {
    if (error instanceof DomainError) {
      return reply.code(error.status).send({ error: { code: error.code, message: error.message, details: error.details } });
    }
    if (error instanceof ZodError) {
      const first = error.issues[0];
      return reply.code(422).send({
        error: { code: "VALIDATION", message: `Donnée invalide : ${first?.path.join(".") || "requête"} (${first?.message}).`, details: error.issues },
      });
    }
    if (error?.code === "P0001") {
      const code = String(error.message);
      return reply.code(409).send({ error: { code, message: INTEGRITY_MESSAGES[code] ?? code } });
    }
    if (error?.code === "23505") {
      return reply.code(409).send({ error: { code: "CONFLICT", message: "Cette valeur existe déjà." } });
    }
    if (error?.statusCode && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: { code: "BAD_REQUEST", message: error.message } });
    }
    request.log.error(error);
    return reply.code(500).send({ error: { code: "SERVER_ERROR", message: "Erreur du serveur. Réessayez." } });
  });

  await registerRoutes(app);
  return app;
}

async function main() {
  const applied = await migrate();
  if (applied.length) console.log(`Migrations appliquées : ${applied.join(", ")}`);
  await ensureDefaults();
  const app = await buildServer();
  await app.listen({ port: config.port, host: config.host });
  const shutdown = async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

if (process.env.NODE_ENV !== "test") {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
