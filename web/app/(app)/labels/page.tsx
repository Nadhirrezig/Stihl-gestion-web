"use client";

import { Printer } from "lucide-react";
import { useMemo, useState } from "react";
import { BarcodeSvg } from "@/components/BarcodeSvg";
import { PrintJob } from "@/components/Export";
import { Button, CloseButton, Dialog, Field, PageHead, SearchBox, useMore, Waiting } from "@/components/ui";
import { api } from "@/lib/api";
import { plural, refs, searchable } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { Article } from "@/lib/types";

/**
 * Codes-barres : créer ceux qui manquent (EAN-13 interne, donné par le serveur), puis imprimer
 * les étiquettes d'un article (rouleau 58 mm, étiquette de 20 mm).
 */
export default function LabelsPage() {
  const { can, notify, notifyError } = useSession();
  const articles = useApi<Article[]>("/articles?limit=10000");
  const [q, setQ] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [copies, setCopies] = useState("1");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [printing, setPrinting] = useState(false);

  const missing = (articles.data ?? []).filter((a) => !a.barcode).length;
  const rows = useMemo(() => {
    const words = searchable(q).split(/\s+/).filter(Boolean);
    return (articles.data ?? []).filter((a) => {
      const text = searchable(`${a.designation} ${a.productRef ?? ""} ${a.reference} ${a.barcode ?? ""}`);
      return words.every((w) => text.includes(w));
    });
  }, [articles.data, q]);
  const { visible, more } = useMore(rows, q);
  const selected = articles.data?.find((a) => a.id === selectedId && a.barcode);
  const n = Math.min(Number(copies) || 0, 999);

  const generate = async () => {
    setBusy(true);
    try {
      const created = await api<unknown[]>("/barcodes/generate", { body: {} });
      notify(created.length > 1 ? `${created.length} codes-barres créés.` : "1 code-barres créé.");
      setAsking(false);
      await articles.reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const label = (a: Article, height: number) => (
    <>
      <span className="label-name">{a.designation}</span>
      <span className="label-ref">{a.reference}</span>
      <BarcodeSvg value={a.barcode!} height={height} />
    </>
  );

  return (
    <div className="page">
      <PageHead title="Codes-barres" text="Choisissez un article pour imprimer ses étiquettes." />
      {articles.error || !articles.data ? (
        <Waiting of={articles} />
      ) : (
        <>
          {missing > 0 && (
            <section className="call">
              <div>
                <h2>{missing > 1 ? `${missing} articles n'ont pas de code-barres.` : "1 article n'a pas de code-barres."}</h2>
                <p>{can("MANAGE_ARTICLES") ? "Le système peut créer les codes à votre place." : "Demandez à un responsable de les créer."}</p>
              </div>
              {can("MANAGE_ARTICLES") && <Button size="big" onClick={() => setAsking(true)}>Créer les codes</Button>}
            </section>
          )}
          <div className="filters"><SearchBox label="Chercher un article" value={q} onChange={setQ} /></div>
          <div className="split">
            <div className="card table-card">
              <table className="table" style={{ minWidth: 560 }}>
                <thead>
                  <tr><th scope="col" style={{ width: "60%" }}>Article</th><th scope="col">Code-barres</th></tr>
                </thead>
                <tbody>
                  {visible.map((a) =>
                    a.barcode ? (
                      <tr key={a.id} className={`pick ${a.id === selected?.id ? "sel" : ""}`} onClick={() => setSelectedId(a.id)}>
                        <th scope="row"><button type="button" className="name" aria-expanded={a.id === selected?.id}>{a.designation}</button><div className="ref">{refs(a.productRef, a.reference)}</div></th>
                        <td>{a.barcode}</td>
                      </tr>
                    ) : (
                      <tr key={a.id} className="off">
                        <th scope="row"><div className="name">{a.designation}</div><div className="ref">{refs(a.productRef, a.reference)}</div></th>
                        <td>Pas encore de code</td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
              {rows.length === 0 && <p className="empty">{q ? "Aucun article trouvé. Essayez un autre mot." : "Il n'y a pas encore d'article."}</p>}
              {more}
            </div>
            {selected && (
              <section className="card detail" aria-label="Étiquettes à imprimer">
                <div className="detail-head">
                  <div><h2>{selected.designation}</h2><div className="small">{refs(selected.productRef, selected.reference)}</div></div>
                  <CloseButton onClick={() => setSelectedId(null)} />
                </div>
                <div className="label-preview">{label(selected, 40)}</div>
                <Field label="Combien d'étiquettes ?" help="999 au plus.">
                  <input value={copies} onChange={(e) => setCopies(e.target.value.replace(/\D/g, "").slice(0, 3))} inputMode="numeric" />
                </Field>
                <Button size="big" icon={<Printer size={22} aria-hidden />} onClick={() => setPrinting(true)} disabled={n < 1}>Imprimer {n > 0 && plural(n, "étiquette", "étiquettes")}</Button>
                <p className="small">Dans la fenêtre suivante, choisissez l&apos;imprimante d&apos;étiquettes (rouleau de 58 mm).</p>
              </section>
            )}
          </div>
        </>
      )}
      {printing && selected && (
        <PrintJob page="margin: 0;" onDone={() => setPrinting(false)}>
          {Array.from({ length: n }, (_, i) => <div key={i} className="print-label">{label(selected, 30)}</div>)}
        </PrintJob>
      )}
      {asking && (
        <Dialog title="Créer les codes-barres ?" onClose={() => setAsking(false)} confirm={{ label: "Oui, créer", onClick: generate, disabled: busy }}>
          <p>{missing > 1 ? `Un code est donné à chacun des ${missing} articles qui n'en ont pas.` : "Un code est donné à l'article qui n'en a pas."} Les codes existants ne changent pas.</p>
        </Dialog>
      )}
    </div>
  );
}
