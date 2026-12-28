"use client";

import { FileDown } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Button, Dialog, Message } from "@/components/ui";
import { barcodeCsv, barcodeExport, downloadCsv } from "@/lib/csv";
import { fileDate, plural } from "@/lib/format";
import type { Article } from "@/lib/types";

/** Bouton « Codes-barres (CSV) » : tous les articles qui ont un code-barres, sans tenir compte de la recherche. */
export function BarcodeCsvButton({ articles }: { articles: Article[] | null }) {
  const [open, setOpen] = useState(false);
  const { rows, leftOut } = useMemo(() => barcodeExport(articles ?? []), [articles]);

  const download = () => {
    downloadCsv(`codes-barres-articles-${fileDate()}.csv`, barcodeCsv(rows));
    setOpen(false);
  };

  return (
    <>
      <Button variant="secondary" icon={<FileDown size={20} aria-hidden />} onClick={() => setOpen(true)} disabled={!articles}>Codes-barres (CSV)</Button>
      {open && (
        <Dialog
          title="Exporter les codes-barres"
          onClose={() => setOpen(false)}
          closeLabel="Retour"
          confirm={{ label: "Télécharger le fichier", onClick: download, disabled: rows.length === 0 }}
        >
          {rows.length > 0 ? (
            <p>
              <strong>{plural(rows.length, "article", "articles")}</strong> avec un code-barres dans le fichier.
            </p>
          ) : (
            <Message kind="info">Aucun article à exporter. Donnez d&apos;abord un code-barres aux articles.</Message>
          )}
          {leftOut.length > 0 && (
            <>
              <Message kind="warning">
                {plural(leftOut.length, "article a un code-barres mais ne sera pas", "articles ont un code-barres mais ne seront pas")} dans le fichier. À corriger :
              </Message>
              <ul className="left-out">
                {leftOut.map(({ article, reason }) => (
                  <li key={article.id}>
                    <Link href={`/articles?article=${article.id}`} onClick={() => setOpen(false)}>{article.designation}</Link> : {reason}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Dialog>
      )}
    </>
  );
}
