import { Errors } from "./errors.js";
import { Normalizer } from "./normalizer.js";

/** Règles de validation métier, reprises de Validators.kt. */
export const Limits = {
  MAX_DESIGNATION: 120,
  MAX_CODE: 64,
  MAX_QUANTITY: 1_000_000,
  MAX_TEXT: 200,
  MAX_SERIALS_PER_OPERATION: 500,
  PIN_MIN: 4,
  PIN_MAX: 6,
};

function boundedName(raw: string, max: number, empty: string, tooLong: string): string {
  const value = Normalizer.displayText(raw ?? "");
  if (!value) throw Errors.validation(empty);
  if (value.length > max) throw Errors.validation(tooLong);
  return value;
}

export type CodePair = { raw: string; normalized: string };

function code(raw: string, label: string): CodePair {
  const cleaned = Normalizer.cleanRaw(raw ?? "");
  const normalized = Normalizer.code(raw ?? "");
  if (!normalized) throw Errors.validation(`${label} est vide.`);
  if (normalized.length > Limits.MAX_CODE) throw Errors.validation(`${label} est trop long (${Limits.MAX_CODE} max).`);
  return { raw: cleaned, normalized };
}

export const Validators = {
  designation: (raw: string) =>
    boundedName(raw, Limits.MAX_DESIGNATION, "La désignation est obligatoire.",
      `La désignation ne doit pas dépasser ${Limits.MAX_DESIGNATION} caractères.`),
  categoryName: (raw: string) =>
    boundedName(raw, 60, "Le nom de la catégorie est obligatoire.", "Le nom de la catégorie est trop long (60 max)."),
  userName: (raw: string) =>
    boundedName(raw, 60, "Le nom de l'utilisateur est obligatoire.", "Le nom de l'utilisateur est trop long (60 max)."),
  roleName: (raw: string) =>
    boundedName(raw, 40, "Le nom du rôle est obligatoire.", "Le nom du rôle est trop long (40 max)."),

  /** Code PIN : 4 à 6 chiffres. */
  pin(raw: string): string {
    if (typeof raw !== "string" || !/^[0-9]{4,6}$/.test(raw)) {
      throw Errors.validation(`Le code PIN doit comporter ${Limits.PIN_MIN} à ${Limits.PIN_MAX} chiffres.`);
    }
    return raw;
  },

  nonNegativeQuantity(value: number, label: string): number {
    if (!Number.isInteger(value)) throw Errors.validation(`${label} doit être un nombre entier.`);
    if (value < 0) throw Errors.validation(`${label} ne peut pas être négatif(ve).`);
    if (value > Limits.MAX_QUANTITY) throw Errors.validation(`${label} est trop élevé(e) (max ${Limits.MAX_QUANTITY}).`);
    return value;
  },

  positiveQuantity(value: number | null | undefined, label = "La quantité"): number {
    const quantity = Validators.nonNegativeQuantity(value ?? 0, label);
    if (quantity === 0) throw Errors.validation(`${label} doit être au moins 1.`);
    return quantity;
  },

  barcode: (raw: string) => code(raw, "Le code-barres"),
  serial: (raw: string) => code(raw, "Le numéro de série"),
  /** « Ref° » du produit : facultative, sans espaces, écrite comme l'utilisateur l'a saisie. */
  productRef(raw: string | null | undefined): string | null {
    const value = Normalizer.cleanRaw(raw ?? "").replace(/\s+/g, "");
    if (!value) return null;
    if (value.length > Limits.MAX_CODE) throw Errors.validation(`La Ref° est trop longue (${Limits.MAX_CODE} max).`);
    return value;
  },

  /** Valide une liste de n° de série et refuse les doublons dans la même saisie. */
  serialList(raws: string[]): CodePair[] {
    const values = (raws ?? []).filter((r) => r && r.trim()).map((r) => code(r, "Le numéro de série"));
    if (values.length > Limits.MAX_SERIALS_PER_OPERATION) {
      throw Errors.validation(`Trop de numéros de série en une seule opération (max ${Limits.MAX_SERIALS_PER_OPERATION}).`);
    }
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const v of values) (seen.has(v.normalized) ? duplicates : seen).add(v.normalized);
    if (duplicates.size) throw Errors.duplicateSerial(`Numéro de série saisi plusieurs fois : ${[...duplicates].join(", ")}.`);
    return values;
  },

  /** « N° Facture achat », écrit comme sur la facture ; unique sans tenir compte des espaces ni des majuscules. */
  purchaseNumber(raw: string): CodePair {
    const value = Normalizer.displayText(Normalizer.cleanRaw(raw ?? ""));
    if (!value) throw Errors.validation("Le N° Facture achat est obligatoire.");
    if (value.length > Limits.MAX_CODE) throw Errors.validation(`Le N° Facture achat est trop long (${Limits.MAX_CODE} max).`);
    return { raw: value, normalized: Normalizer.code(value) };
  },

  optionalText(raw: string | null | undefined): string | null {
    if (raw == null) return null;
    const value = Normalizer.displayText(raw);
    if (!value) return null;
    if (value.length > Limits.MAX_TEXT) throw Errors.validation(`Texte trop long (${Limits.MAX_TEXT} caractères max).`);
    return value;
  },

  requiredReason(raw: string | null | undefined): string {
    const value = Validators.optionalText(raw);
    if (!value) throw Errors.validation("Le motif est obligatoire pour cette opération.");
    return value;
  },
};
