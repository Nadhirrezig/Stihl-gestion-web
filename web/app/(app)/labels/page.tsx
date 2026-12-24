"use client";

import { Printer, Wand2 } from "lucide-react";
import { useEffect, useState } from "react";
import { BarcodeSvg } from "@/components/BarcodeSvg";
import { Button, ConfirmDialog, Loading, ScanInput, ScreenScaffold, SectionCard, TextField } from "@/components/ui";
import { api } from "@/lib/api";
import { useApi, useSession } from "@/lib/session";
import type { Article } from "@/lib/types";

type Lookup = { status: string; matches: { article: Article }[] };

/**
 * Codes-barres (LabelsScreen.kt) : 1. génération des codes EAN-13 internes manquants,
 * 2. choix d'un article et impression d'étiquettes (58 mm × 20 mm, via l'impression du navigateur).
 */
export default function LabelsPage() {
  const { can, notify, notifyError } = useSession();
  const articles = useApi<Article[]>("/articles");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Article | null>(null);
  const [copies, setCopies] = useState("1");
  const [search, setSearch] = useState("");
  const [printing, setPrinting] = useState(false);

  const missing = (articles.data ?? []).filter((a) => !a.barcode);
  const labelled = (articles.data ?? []).filter((a) => a.barcode && (!search || `${a.designation} ${a.reference} ${a.barcode}`.toLowerCase().includes(search.toLowerCase())));
  const n = Math.min(Math.max(Number(copies) || 0, 0), 999);

  useEffect(() => {
    if (!printing) return;
    const t = setTimeout(() => {
      window.print();
      setPrinting(false);
    }, 100);
    return () => clearTimeout(t);
  }, [printing]);

  const generate = async () => {
    setBusy(true);
    try {
      const res = await api<unknown[]>("/barcodes/generate", { body: {} });
      notify(`${res.length} code(s)-barres générés.`);
      setConfirm(false);
      await articles.reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const pick = async (code: string) => {
    try {
      const r = await api<Lookup>(`/lookup?code=${encodeURIComponent(code)}`);
      const a = r.matches[0]?.article;
      if (!a) notify(`Code inconnu : ${code}.`, true);
      else if (!a.barcode) notify(`${a.designation} n'a pas encore de code-barres : générez-le d'abord.`, true);
      else setSelected(a);
    } catch (e) {
      notifyError(e);
    }
  };

  return (
    <ScreenScaffold title="Codes-barres" wide>
      {!articles.data ? (
        <Loading />
      ) : (
        <div className="grid-2">
          <div className="stack">
            <SectionCard title={`1. À générer (${missing.length})`}>
              {missing.length === 0 ? (
                <span className="muted">Tous les articles actifs ont un code-barres.</span>
              ) : (
                <>
                  <div className="list">
                    {missing.slice(0, 10).map((a) => (
                      <div key={a.id} className="list-item"><span className="grow ellipsis">{a.designation}</span><span className="muted">{a.reference}</span></div>
                    ))}
                  </div>
                  {missing.length > 10 && <span className="muted">… et {missing.length - 10} autre(s).</span>}
                  {can("MANAGE_ARTICLES") && <Button icon={<Wand2 size={20} />} onClick={() => setConfirm(true)}>Générer</Button>}
                </>
              )}
            </SectionCard>
            <SectionCard title="2. Choisir un article">
              <ScanInput label="Scanner le code, la référence ou un n° de série" onScan={pick} autoFocus={false} />
              <TextField label="…ou rechercher" value={search} onChange={setSearch} />
              <div className="list" style={{ maxHeight: 360, overflow: "auto" }}>
                {labelled.map((a) => (
                  <button key={a.id} className="list-item" onClick={() => setSelected(a)}>
                    <span className="grow"><div className="list-title ellipsis">{a.designation}</div><div className="list-sub">{a.reference} · {a.barcode}</div></span>
                  </button>
                ))}
              </div>
            </SectionCard>
          </div>
          <SectionCard title="Aperçu et impression">
            {!selected ? (
              <span className="muted">Choisissez un article pour afficher son étiquette.</span>
            ) : (
              <>
                <div className="label-preview">
                  <span className="label-name">{selected.designation}</span>
                  <span className="label-ref">{selected.reference}</span>
                  <BarcodeSvg value={selected.barcode!} />
                </div>
                <TextField label="Nombre d'étiquettes (1 à 999)" value={copies} onChange={setCopies} inputMode="numeric" />
                <Button icon={<Printer size={20} />} disabled={n < 1} onClick={() => setPrinting(true)}>Imprimer {n} étiquette(s)</Button>
                <span className="muted">Rouleau 58 mm, étiquette de 2 cm. Choisissez l&apos;imprimante d&apos;étiquettes dans la fenêtre d&apos;impression.</span>
              </>
            )}
          </SectionCard>
        </div>
      )}
      {printing && selected && (
        <div className="print-area">
          {Array.from({ length: n }, (_, i) => (
            <div key={i} className="print-label">
              <span className="label-name">{selected.designation}</span>
              <span className="label-ref">{selected.reference}</span>
              <BarcodeSvg value={selected.barcode!} height={30} />
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog open={confirm} title="Générer les codes-barres ?" confirmLabel="Générer" onConfirm={generate} onCancel={() => setConfirm(false)} busy={busy}>
        Un code EAN-13 interne (commençant par 2) sera attribué à chacun des {missing.length} article(s) sans code-barres.
      </ConfirmDialog>
    </ScreenScaffold>
  );
}
