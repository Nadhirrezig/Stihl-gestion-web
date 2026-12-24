import pg from "pg";
import { config } from "../config.js";

// BIGINT (int8) et COUNT(*) : renvoyés en nombre JavaScript (les identifiants restent < 2^53).
pg.types.setTypeParser(20, (value) => Number(value));

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 20 });

export type Db = pg.PoolClient;

/**
 * Toutes les écritures passent par [tx] et sont exécutées l'une après l'autre (verrou global) :
 * les numéros row_version sont ainsi attribués dans l'ordre des validations, et la synchronisation
 * incrémentale (GET /api/sync/pull) ne peut jamais sauter une ligne validée « en retard ».
 * Les écritures sont courtes (quelques millisecondes) : largement suffisant pour un dépôt.
 */
export const WRITE_LOCK = 4_241;

/**
 * Exécute [work] dans une transaction. Toute erreur annule la transaction entière :
 * un mouvement et la mise à jour du solde sont toujours écrits ensemble, ou pas du tout.
 */
export async function tx<T>(work: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [WRITE_LOCK]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Lecture simple hors transaction. */
export async function query<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []): Promise<T[]> {
  const result = await pool.query<T>(text, params);
  return result.rows;
}

/** Verrou de cohérence entre mouvements (partagé) et ouverture d'inventaire (exclusif). */
export const STOCK_LOCK = 4_242;
