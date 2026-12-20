/** Configuration lue dans l'environnement (voir .env.example à la racine du dépôt). */
function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Variable d'environnement manquante : ${name}`);
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  host: process.env.HOST ?? "0.0.0.0",
  databaseUrl: required("DATABASE_URL", "postgres://stihl:stihl@localhost:5432/stihl"),
  jwtSecret: required("JWT_SECRET", process.env.NODE_ENV === "production" ? undefined : "dev-secret-change-me"),
  /** Durée de validité d'une connexion (web et tablette). */
  tokenTtl: process.env.TOKEN_TTL ?? "12h",
  /** Origines autorisées pour le navigateur, séparées par des virgules ; vide = toutes. */
  corsOrigins: (process.env.CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
};
