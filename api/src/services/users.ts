import { pool, tx, query, type Db } from "../db/pool.js";
import { Errors } from "../domain/errors.js";
import { Normalizer } from "../domain/normalizer.js";
import {
  ALL_PERMISSIONS,
  DEFAULT_ADMIN_PIN,
  DEFAULT_ROLES,
  effectivePermissions,
  parsePermissions,
  Permissions,
  PermissionGroups,
} from "../domain/permissions.js";
import { LOCK_MILLIS, MAX_PIN_ATTEMPTS, PinHasher } from "../domain/pin.js";
import { Validators } from "../domain/validators.js";
import { loadActor, requireActor } from "./actors.js";
import { iso } from "./mappers.js";

/**
 * Comptes, rôles et connexion (repris de UserRepository.kt).
 * - Chaque compte se connecte avec son code PIN (4 à 6 chiffres, jamais stocké en clair) ;
 *   5 codes faux de suite bloquent le compte 30 secondes.
 * - Le rôle Administrateur a tous les droits et ne se modifie pas ; gérer comptes et rôles lui est réservé.
 */

function toRole(r: any) {
  return {
    id: r.id,
    name: r.name,
    isAdmin: r.is_admin,
    permissions: r.is_admin ? ALL_PERMISSIONS : parsePermissions(r.permissions),
    userCount: r.user_count ?? undefined,
  };
}

function toUser(r: any) {
  return {
    id: r.id,
    displayName: r.display_name,
    isActive: r.is_active,
    hasPin: r.pin_hash != null,
    mustChangePin: r.must_change_pin,
    lockedUntil: iso(r.locked_until),
    role: { id: r.role_id, name: r.role_name, isAdmin: r.is_admin },
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

const userSelect = `u.*, r.name AS role_name, r.is_admin FROM users u JOIN roles r ON r.id = u.role_id`;

function withPin(pin: string) {
  const salt = PinHasher.newSalt();
  return { hash: PinHasher.hash(pin, salt), salt };
}

/** Catalogue des droits, pour l'éditeur de rôle (un interrupteur par droit réglable). */
export function permissionCatalog() {
  return {
    groups: Object.entries(PermissionGroups).map(([key, label]) => ({ key, label })),
    permissions: ALL_PERMISSIONS.map((key) => ({ key, ...Permissions[key] })),
  };
}

/** Premier démarrage : rôles par défaut et un administrateur avec le code PIN provisoire 0000. */
export async function ensureDefaults() {
  await tx(async (db) => {
    const { rows } = await db.query("SELECT count(*)::int AS n FROM roles");
    if (rows[0].n === 0) {
      for (const role of DEFAULT_ROLES) {
        await db.query("INSERT INTO roles(name, normalized_name, is_admin, permissions) VALUES ($1, $2, $3, $4)", [
          role.name,
          Normalizer.nameKey(role.name),
          role.isAdmin,
          role.permissions,
        ]);
      }
    }
    const users = await db.query("SELECT count(*)::int AS n FROM users");
    if (users.rows[0].n === 0) {
      const admin = await db.query("SELECT id FROM roles WHERE is_admin ORDER BY id LIMIT 1");
      if (!admin.rows[0]) throw Errors.integrity("Rôle Administrateur introuvable.");
      const { hash, salt } = withPin(DEFAULT_ADMIN_PIN);
      await db.query(
        `INSERT INTO users(display_name, normalized_name, role_id, pin_hash, pin_salt, must_change_pin)
         VALUES ('Administrateur', 'administrateur', $1, $2, $3, TRUE)`,
        [admin.rows[0].id, hash, salt],
      );
    }
  });
}

// ---------------------------------------------------------------- Connexion

/** Comptes proposés sur l'écran de connexion (« touchez votre nom ») : actifs uniquement, sans aucune donnée sensible. */
export async function loginDirectory() {
  const rows = await query(`SELECT ${userSelect} WHERE u.is_active ORDER BY lower(u.display_name)`);
  return rows.map((r) => ({ id: r.id, displayName: r.display_name, roleName: r.role_name, hasPin: r.pin_hash != null }));
}

export type LoginResult =
  | { status: "SUCCESS"; userId: number; mustChangePin: boolean }
  | { status: "WRONG_PIN"; remainingAttempts: number }
  | { status: "LOCKED"; lockedUntil: string }
  | { status: "DISABLED" }
  | { status: "NO_PIN" };

export async function login(userId: number, pin: string): Promise<LoginResult> {
  return tx(async (db) => {
    const { rows } = await db.query("SELECT * FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const user = rows[0];
    if (!user) throw Errors.notFound("Utilisateur");
    const now = Date.now();
    const lockedUntil: Date | null = user.locked_until;
    if (!user.is_active) return { status: "DISABLED" };
    if (!user.pin_hash || !user.pin_salt) return { status: "NO_PIN" };
    if (lockedUntil && now < lockedUntil.getTime()) return { status: "LOCKED", lockedUntil: lockedUntil.toISOString() };
    if (PinHasher.matches(String(pin ?? ""), user.pin_salt, user.pin_hash)) {
      if (user.failed_pin_attempts !== 0 || lockedUntil) {
        await db.query("UPDATE users SET failed_pin_attempts = 0, locked_until = NULL WHERE id = $1", [userId]);
      }
      return { status: "SUCCESS", userId, mustChangePin: user.must_change_pin };
    }
    const attempts = user.failed_pin_attempts + 1;
    if (attempts >= MAX_PIN_ATTEMPTS) {
      const until = new Date(now + LOCK_MILLIS);
      await db.query("UPDATE users SET failed_pin_attempts = 0, locked_until = $2 WHERE id = $1", [userId, until]);
      return { status: "LOCKED", lockedUntil: until.toISOString() };
    }
    await db.query("UPDATE users SET failed_pin_attempts = $2, locked_until = NULL WHERE id = $1", [userId, attempts]);
    return { status: "WRONG_PIN", remainingAttempts: MAX_PIN_ATTEMPTS - attempts };
  });
}

/** Profil de l'utilisateur connecté, avec ses droits effectifs (l'interface masque ce qui n'est pas permis). */
export async function me(userId: number) {
  const rows = await query(`SELECT ${userSelect} WHERE u.id = $1`, [userId]);
  const actor = await loadActor(pool, userId);
  if (!rows[0] || !actor || !actor.isActive) throw Errors.noActiveUser();
  return { ...toUser(rows[0]), permissions: effectivePermissions(actor.role) };
}

/** Changement de son propre code PIN ; l'ancien est exigé, sauf pour un PIN provisoire. */
export async function changeOwnPin(userId: number, currentPin: string | null | undefined, newPin: string) {
  await tx(async (db) => {
    const { rows } = await db.query("SELECT * FROM users WHERE id = $1 AND is_active FOR UPDATE", [userId]);
    const user = rows[0];
    if (!user) throw Errors.noActiveUser();
    const clean = Validators.pin(newPin);
    if (!user.must_change_pin) {
      const ok = user.pin_hash && user.pin_salt && currentPin != null && PinHasher.matches(currentPin, user.pin_salt, user.pin_hash);
      if (!ok) throw Errors.validation("Code PIN actuel incorrect.");
    }
    if (user.pin_hash && user.pin_salt && PinHasher.matches(clean, user.pin_salt, user.pin_hash)) {
      throw Errors.validation("Choisissez un code PIN différent de l'actuel.");
    }
    const { hash, salt } = withPin(clean);
    await db.query(
      `UPDATE users SET pin_hash = $2, pin_salt = $3, must_change_pin = FALSE, failed_pin_attempts = 0,
              locked_until = NULL, updated_at = now() WHERE id = $1`,
      [userId, hash, salt],
    );
  });
}

// ---------------------------------------------------------------- Comptes (administrateur)

export async function listUsers(actorId: number) {
  await requireActor(pool, actorId, "MANAGE_USERS");
  const rows = await query(`SELECT ${userSelect} ORDER BY u.is_active DESC, lower(u.display_name)`);
  return rows.map(toUser);
}

async function requireUniqueName(db: Db, name: string, exceptId: number | null) {
  const { rows } = await db.query("SELECT id FROM users WHERE normalized_name = $1", [Normalizer.nameKey(name)]);
  if (rows[0] && rows[0].id !== exceptId) throw Errors.validation(`Un utilisateur s'appelle déjà « ${name} ».`);
}

export async function createUser(actorId: number, input: { displayName: string; roleId: number; pin: string }) {
  return tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_USERS");
    const name = Validators.userName(input.displayName);
    await requireUniqueName(db, name, null);
    const role = await db.query("SELECT id FROM roles WHERE id = $1", [input.roleId]);
    if (!role.rows[0]) throw Errors.notFound("Rôle");
    const { hash, salt } = withPin(Validators.pin(input.pin));
    const { rows } = await db.query(
      `INSERT INTO users(display_name, normalized_name, role_id, pin_hash, pin_salt) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [name, Normalizer.nameKey(name), input.roleId, hash, salt],
    );
    return rows[0].id as number;
  });
}

export async function updateUser(actorId: number, id: number, input: { displayName: string; roleId: number; isActive: boolean }) {
  await tx(async (db) => {
    const actor = await requireActor(db, actorId, "MANAGE_USERS");
    const { rows } = await db.query("SELECT * FROM users WHERE id = $1 FOR UPDATE", [id]);
    const user = rows[0];
    if (!user) throw Errors.notFound("Utilisateur");
    const name = Validators.userName(input.displayName);
    await requireUniqueName(db, name, id);
    const newRole = (await db.query("SELECT * FROM roles WHERE id = $1", [input.roleId])).rows[0];
    const oldRole = (await db.query("SELECT * FROM roles WHERE id = $1", [user.role_id])).rows[0];
    if (!newRole || !oldRole) throw Errors.notFound("Rôle");
    if (id === actor.id) {
      if (!input.isActive) throw Errors.invalidState("Vous ne pouvez pas désactiver votre propre compte.");
      if (!newRole.is_admin) throw Errors.invalidState("Vous ne pouvez pas retirer le rôle Administrateur à votre propre compte.");
    }
    const losesAdmin = oldRole.is_admin && user.is_active && (!newRole.is_admin || !input.isActive);
    if (losesAdmin) {
      // Verrou sur les administrateurs actifs : deux retraits simultanés ne peuvent pas laisser zéro administrateur.
      const admins = await db.query(
        "SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.is_admin AND u.is_active FOR UPDATE OF u",
      );
      if (admins.rows.length <= 1) throw Errors.invalidState("Il doit rester au moins un administrateur actif.");
    }
    if (user.display_name !== name || user.role_id !== input.roleId || user.is_active !== input.isActive) {
      await db.query(
        "UPDATE users SET display_name = $2, normalized_name = $3, role_id = $4, is_active = $5, updated_at = now() WHERE id = $1",
        [id, name, Normalizer.nameKey(name), input.roleId, input.isActive],
      );
    }
  });
}

/** Définit (ou redéfinit, en cas d'oubli) le code PIN d'un compte ; débloque le compte. */
export async function setUserPin(actorId: number, id: number, pin: string) {
  await tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_USERS");
    const { hash, salt } = withPin(Validators.pin(pin));
    const { rowCount } = await db.query(
      `UPDATE users SET pin_hash = $2, pin_salt = $3, must_change_pin = FALSE, failed_pin_attempts = 0,
              locked_until = NULL, updated_at = now() WHERE id = $1`,
      [id, hash, salt],
    );
    if (!rowCount) throw Errors.notFound("Utilisateur");
  });
}

// ---------------------------------------------------------------- Rôles (administrateur)

export async function listRoles() {
  const rows = await query(
    `SELECT r.*, (SELECT count(*)::int FROM users u WHERE u.role_id = r.id) AS user_count
       FROM roles r ORDER BY r.is_admin DESC, lower(r.name)`,
  );
  return rows.map(toRole);
}

async function requireUniqueRoleName(db: Db, name: string, exceptId: number | null) {
  const { rows } = await db.query("SELECT id FROM roles WHERE normalized_name = $1", [Normalizer.nameKey(name)]);
  if (rows[0] && rows[0].id !== exceptId) throw Errors.validation(`Le rôle « ${name} » existe déjà.`);
}

export async function createRole(actorId: number, input: { name: string; permissions: string[] }) {
  return tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_USERS");
    const name = Validators.roleName(input.name);
    await requireUniqueRoleName(db, name, null);
    const { rows } = await db.query(
      "INSERT INTO roles(name, normalized_name, is_admin, permissions) VALUES ($1, $2, FALSE, $3) RETURNING id",
      [name, Normalizer.nameKey(name), parsePermissions(input.permissions ?? [])],
    );
    return rows[0].id as number;
  });
}

export async function updateRole(actorId: number, id: number, input: { name: string; permissions: string[] }) {
  await tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_USERS");
    const role = (await db.query("SELECT * FROM roles WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!role) throw Errors.notFound("Rôle");
    if (role.is_admin) throw Errors.invalidState("Le rôle Administrateur a tous les droits et ne se modifie pas.");
    const name = Validators.roleName(input.name);
    await requireUniqueRoleName(db, name, id);
    const stored = parsePermissions(input.permissions ?? []);
    await db.query("UPDATE roles SET name = $2, normalized_name = $3, permissions = $4, updated_at = now() WHERE id = $1", [
      id,
      name,
      Normalizer.nameKey(name),
      stored,
    ]);
  });
}

export async function deleteRole(actorId: number, id: number) {
  await tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_USERS");
    const role = (await db.query("SELECT * FROM roles WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!role) throw Errors.notFound("Rôle");
    if (role.is_admin) throw Errors.invalidState("Le rôle Administrateur ne peut pas être supprimé.");
    const count = (await db.query("SELECT count(*)::int AS n FROM users WHERE role_id = $1", [id])).rows[0].n;
    if (count > 0) {
      throw Errors.invalidState(`Le rôle « ${role.name} » est attribué à ${count} utilisateur(s) : changez d'abord leur rôle.`);
    }
    await db.query("DELETE FROM roles WHERE id = $1", [id]);
  });
}
