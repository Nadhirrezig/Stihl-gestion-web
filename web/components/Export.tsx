"use client";

import { Download, Printer } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui";
import { formatDateTime, formatNumber, formatSigned } from "@/lib/format";
import { useSession } from "@/lib/session";

/**
 * Boutons « Imprimer » (feuille A4) et « Exporter (Excel) » d'une liste.
 * Les deux donnent exactement les lignes affichées, avec la recherche et le filtre choisis.
 */
export type SheetColumn<T> = {
  label: string;
  value: (row: T) => string | number | Date | null;
  /** Largeur de la colonne Excel, en caractères. */
  width: number;
  /** Colonne réservée au fichier Excel (la feuille A4 reste lisible). */
  excelOnly?: boolean;
  /** Nombre affiché avec son signe : +6, −2. */
  signed?: boolean;
  /** Jamais coupé sur deux lignes à l'impression (références). */
  nowrap?: boolean;
};

type Props<T> = { title: string; detail?: string; file: string; columns: SheetColumn<T>[]; rows: T[]; disabled?: boolean };

export function ExportButtons<T>(props: Props<T>) {
  const { notify } = useSession();
  const [printing, setPrinting] = useState(false);
  const [busy, setBusy] = useState(false);
  const off = props.disabled || props.rows.length === 0;

  const excel = async () => {
    setBusy(true);
    try {
      const { downloadExcel } = await import("@/lib/excel");
      await downloadExcel(props.file, props.title, props.columns, props.rows);
    } catch (e) {
      console.error(e);
      notify("Le fichier Excel n'a pas pu être créé. Réessayez.", true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="secondary" icon={<Printer size={20} aria-hidden />} onClick={() => setPrinting(true)} disabled={off}>Imprimer</Button>
      <Button variant="secondary" icon={<Download size={20} aria-hidden />} onClick={excel} disabled={off || busy}>Exporter (Excel)</Button>
      {printing && (
        <PrintJob page="size: A4; margin: 14mm 12mm 16mm; @bottom-right { content: 'Page ' counter(page) ' sur ' counter(pages); font: 9pt sans-serif; }" onDone={() => setPrinting(false)}>
          <Sheet {...props} />
        </PrintJob>
      )}
    </>
  );
}

function Sheet<T>(props: Props<T>) {
  const { user } = useSession();
  const columns = props.columns.filter((c) => !c.excelOnly);
  const cell = (c: SheetColumn<T>, r: T) => {
    const v = c.value(r);
    if (v instanceof Date) return formatDateTime(v.toISOString());
    if (typeof v === "number") return c.signed ? formatSigned(v) : formatNumber(v);
    return v ?? "";
  };
  const cls = columns.map((c) => {
    if (c.nowrap) return "nowrap";
    const values = props.rows.map(c.value);
    return values.some((v) => typeof v === "number") ? "num" : values.some((v) => v instanceof Date) ? "nowrap" : undefined;
  });
  return (
    <div className="sheet">
      <div className="sheet-head">
        <div>
          <small>Gestion Inventaire</small>
          <h1>{props.title}</h1>
          {props.detail}
        </div>
        <p>Imprimé le {formatDateTime(new Date().toISOString())}<br />par {user?.displayName}</p>
      </div>
      <table>
        <thead>
          <tr>{columns.map((c, i) => <th key={c.label} className={cls[i]}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {props.rows.map((r, n) => (
            <tr key={n}>{columns.map((c, i) => <td key={c.label} className={cls[i]}>{cell(c, r)}</td>)}</tr>
          ))}
        </tbody>
      </table>
      <p className="sheet-foot">Total : {formatNumber(props.rows.length)} {props.rows.length > 1 ? "lignes" : "ligne"}</p>
    </div>
  );
}

/** Met [children] seul sur la feuille, ouvre l'impression du navigateur, puis revient à la page. */
export function PrintJob({ page, onDone, children }: { page: string; onDone: () => void; children: ReactNode }) {
  useEffect(() => {
    document.body.classList.add("printing");
    window.addEventListener("afterprint", onDone);
    // Le temps d'afficher la feuille (et de dessiner les codes-barres).
    const timer = setTimeout(() => window.print(), 100);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", onDone);
      document.body.classList.remove("printing");
    };
    // Une seule impression par montage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return createPortal(
    <div className="print-root">
      <style>{`@page { ${page} }`}</style>
      {children}
    </div>,
    document.body,
  );
}
