import type { Article } from "@/lib/types";

/**
 * Fichier CSV des codes-barres pour l'import « MAJ ARTICLES CODE BARRE » du logiciel de gestion.
 * Une ligne par article, sans titres : Référence;Désignation;Famille;Code Barres (UTF-8, fins de ligne Windows).
 * Le format ne prévoit pas de guillemets d'échappement : le nom est écrit tel quel, sans « ; ».
 */
export type BarcodeExport = {
  rows: Article[];
  /** Articles avec un code-barres, mais refusés par l'import : il manque un champ obligatoire. */
  leftOut: { article: Article; reason: string }[];
};

function problem(a: Article): string | null {
  if (!a.productRef && !a.categoryName) return "pas de Ref° ni de catégorie";
  if (!a.productRef) return "pas de Ref°";
  if (!a.categoryName) return "pas de catégorie";
  // Changer ces champs désignerait un autre article ou une autre famille : on n'exporte pas.
  if ([a.productRef, a.categoryName, a.barcode].some((v) => v?.includes(";"))) return "« ; » dans la Ref°, la catégorie ou le code-barres";
  return null;
}

/** Articles actifs qui ont un code-barres. */
export function barcodeExport(articles: Article[]): BarcodeExport {
  const result: BarcodeExport = { rows: [], leftOut: [] };
  for (const article of articles) {
    if (!article.isActive || !article.barcode) continue;
    const reason = problem(article);
    if (reason) result.leftOut.push({ article, reason });
    else result.rows.push(article);
  }
  return result;
}

export const barcodeCsv = (rows: Article[]) =>
  rows.map((a) => [a.productRef, a.designation.replaceAll(";", ","), a.categoryName, a.barcode].join(";") + "\r\n").join("");

export function downloadCsv(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
