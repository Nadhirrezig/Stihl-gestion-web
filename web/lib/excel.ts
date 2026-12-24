import writeExcelFile from "write-excel-file/browser";
import type { SheetColumn } from "@/components/Export";

/** Excel garde une date sans fuseau : on lui donne l'heure affichée à l'écran. */
const wallClock = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000);

const today = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

/** Fichier .xlsx : une feuille, titres en gras qui restent visibles, nombres et dates utilisables dans Excel. */
export async function downloadExcel<T>(file: string, sheet: string, columns: SheetColumn<T>[], rows: T[]) {
  const head = columns.map((c) => ({ value: c.label, fontWeight: "bold" as const, backgroundColor: "#FFE3D3" }));
  const body = rows.map((r) =>
    columns.map((c) => {
      const value = c.value(r);
      if (value == null || value === "") return null;
      if (value instanceof Date) return { value: wallClock(value), type: Date, format: "dd/mm/yyyy hh:mm" };
      // Texte forcé : un code-barres garde ses zéros du début.
      return typeof value === "number" ? { value, type: Number, ...(c.signed ? { format: "+0;-0;0" } : {}) } : { value, type: String, format: "@" };
    }),
  );
  // Excel refuse ces caractères et plus de 31 lettres dans le nom d'une feuille.
  const name = sheet.replace(/[\\/?*[\]:]/g, " ").slice(0, 31);
  await writeExcelFile([head, ...body], { sheet: name, columns: columns.map((c) => ({ width: c.width })), stickyRowsCount: 1 }).toFile(`${file}-${today()}.xlsx`);
}
