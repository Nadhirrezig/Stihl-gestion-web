import { tx, query, type Db } from "../db/pool.js";
import { Errors } from "../domain/errors.js";
import { Normalizer } from "../domain/normalizer.js";
import { Validators } from "../domain/validators.js";
import { requireActor } from "./actors.js";
import { iso } from "./mappers.js";

/** Catégories : jamais supprimées, seulement désactivées (reprise de CategoryRepository.kt). */
const toCategory = (r: any) => ({
  id: r.id,
  name: r.name,
  isActive: r.is_active,
  articleCount: r.article_count ?? 0,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});

export async function listCategories(includeInactive = true) {
  const rows = await query(
    `SELECT c.*, (SELECT count(*)::int FROM articles a WHERE a.category_id = c.id AND a.is_active) AS article_count
       FROM categories c ${includeInactive ? "" : "WHERE c.is_active"} ORDER BY lower(c.name)`,
  );
  return rows.map(toCategory);
}

async function requireUnique(db: Db, name: string, exceptId: number | null) {
  const { rows } = await db.query("SELECT id FROM categories WHERE normalized_name = $1", [Normalizer.nameKey(name)]);
  if (rows[0] && rows[0].id !== exceptId) throw Errors.validation(`La catégorie « ${name} » existe déjà.`);
}

export async function createCategory(actorId: number, rawName: string) {
  return tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_CATEGORIES");
    const name = Validators.categoryName(rawName);
    await requireUnique(db, name, null);
    const { rows } = await db.query("INSERT INTO categories(name, normalized_name) VALUES ($1, $2) RETURNING id", [
      name,
      Normalizer.nameKey(name),
    ]);
    return rows[0].id as number;
  });
}

export async function updateCategory(actorId: number, id: number, input: { name?: string; isActive?: boolean }) {
  await tx(async (db) => {
    await requireActor(db, actorId, "MANAGE_CATEGORIES");
    const current = (await db.query("SELECT * FROM categories WHERE id = $1 FOR UPDATE", [id])).rows[0];
    if (!current) throw Errors.notFound("Catégorie");
    const name = input.name != null ? Validators.categoryName(input.name) : current.name;
    if (name !== current.name) await requireUnique(db, name, id);
    const active = input.isActive ?? current.is_active;
    if (name !== current.name || active !== current.is_active) {
      await db.query("UPDATE categories SET name = $2, normalized_name = $3, is_active = $4, updated_at = now() WHERE id = $1", [
        id,
        name,
        Normalizer.nameKey(name),
        active,
      ]);
    }
  });
}

export async function requireActiveCategory(db: Db, id: number) {
  const row = (await db.query("SELECT is_active FROM categories WHERE id = $1", [id])).rows[0];
  if (!row) throw Errors.notFound("Catégorie");
  if (!row.is_active) throw Errors.invalidState("Cette catégorie est désactivée : choisissez-en une autre.");
}
