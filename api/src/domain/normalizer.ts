/**
 * Normalisation identique à l'application Android (Normalizer.kt) :
 * - codes-barres et n° de série : caractères de contrôle et espaces supprimés, majuscules ;
 *   les zéros initiaux sont conservés (un code est une chaîne, jamais un nombre) ;
 * - noms (catégories, rôles, utilisateurs) : espaces réduits, minuscules pour l'unicité.
 */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const WHITESPACE = /\s+/g;

export const Normalizer = {
  code: (raw: string) => raw.replace(CONTROL, "").replace(WHITESPACE, "").toUpperCase(),
  displayText: (raw: string) => raw.trim().replace(WHITESPACE, " "),
  nameKey: (raw: string) => raw.trim().replace(WHITESPACE, " ").toLowerCase(),
  /** Valeur brute affichée : caractères de contrôle retirés, espaces de bord retirés. */
  cleanRaw: (raw: string) => raw.replace(CONTROL, "").trim(),
};

/** Échappe %, _ et \ pour un motif LIKE / ILIKE. */
export const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
