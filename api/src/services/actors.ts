import type { Db } from "../db/pool.js";
import { pool } from "../db/pool.js";
import { Errors } from "../domain/errors.js";
import { type Actor, type Permission, parsePermissions, requirePermission } from "../domain/permissions.js";

export type Queryable = { query: (text: string, params?: any[]) => Promise<{ rows: any[] }> };

/** Charge l'utilisateur et son rôle depuis la base : un compte désactivé perd l'accès immédiatement. */
export async function loadActor(db: Queryable, userId: number): Promise<Actor | null> {
  const { rows } = await db.query(
    `SELECT u.id, u.display_name, u.is_active, r.id AS role_id, r.name AS role_name, r.is_admin, r.permissions
       FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    displayName: row.display_name,
    isActive: row.is_active,
    role: { id: row.role_id, name: row.role_name, isAdmin: row.is_admin, permissions: parsePermissions(row.permissions) },
  };
}

/** Re-vérifie l'utilisateur dans la transaction courante puis exige le droit demandé. */
export async function requireActor(db: Queryable, actorId: number | undefined, permission: Permission): Promise<Actor> {
  if (actorId == null) throw Errors.noActiveUser();
  return requirePermission(await loadActor(db, actorId), permission);
}

export const loadActorFromPool = (id: number) => loadActor(pool, id);
