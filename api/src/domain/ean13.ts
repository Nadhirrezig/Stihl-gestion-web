/**
 * Codes EAN-13 internes (repris de Ean13.kt) : préfixe 20 à 29 (plage réservée à l'usage en magasin,
 * jamais attribuée à un produit du commerce) + numéro sur 10 chiffres + clé de contrôle.
 */
export const EAN13_SYMBOLOGY = "EAN_13";

export function checkDigit(first12: string): number {
  if (!/^[0-9]{12}$/.test(first12)) throw new Error(`12 chiffres attendus : ${first12}`);
  const sum = [...first12].reduce((acc, c, i) => acc + Number(c) * (i % 2 === 0 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10;
}

export const isValidEan13 = (code: string) => /^[0-9]{13}$/.test(code) && checkDigit(code.slice(0, 12)) === Number(code[12]);

export function internalEan13(prefix: number, number: number): string {
  if (prefix < 20 || prefix > 29) throw new Error(`Préfixe interne attendu entre 20 et 29 : ${prefix}`);
  if (number < 0 || number > 9_999_999_999) throw new Error(`Numéro hors plage : ${number}`);
  const first12 = String(prefix) + String(number).padStart(10, "0");
  return first12 + checkDigit(first12);
}
