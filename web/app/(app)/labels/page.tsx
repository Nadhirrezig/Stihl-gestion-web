"use client";

import { Check, Plus, Printer } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { A4Sheets, ean13Modules, LABELS_PER_SHEET } from "@/components/A4Labels";
import { BarcodeSvg } from "@/components/BarcodeSvg";
import { PrintJob } from "@/components/Export";
import { Button, CloseButton, Message, PageHead, SearchBox, Tabs, useMore, Waiting } from "@/components/ui";
import { api } from "@/lib/api";
import { plural, refs, searchable } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { Article } from "@/lib/types";

type Line = { id: number; copies: string };
type Coded = Article & { barcode: string };
const hasCode = (a: Article): a is Coded => !!a.barcode;

// La liste reste quand on ouvre une fiche article puis qu'on revient (jusqu'à la fermeture de l'onglet).
const STORED = "etiquettes-a-imprimer";
function readLines(): Line[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORED) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

/**
 * Codes-barres : chercher un article, lui créer un code s'il n'en a pas (EAN-13 interne, donné par le serveur),
 * l'ajouter à la liste, puis imprimer la liste sur planche A4 (5 × 13) ou sur rouleau de 58 mm.
 */
export default function LabelsPage() {
  const { can, notify, notifyError } = useSession();
  const articles = useApi<Article[]>("/articles?limit=10000");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"tous" | "avec" | "sans">("tous");
  const [lines, setLines] = useState<Line[]>(readLines);
  const [format, setFormat] = useState<"a4" | "rouleau">("a4");
  const [creating, setCreating] = useState<number | null>(null);
  const [printing, setPrinting] = useState(false);

  useEffect(() => sessionStorage.setItem(STORED, JSON.stringify(lines)), [lines]);

  const all = useMemo(() => articles.data ?? [], [articles.data]);
  const withCode = useMemo(() => all.filter(hasCode).length, [all]);
  const rows = useMemo(() => {
    const words = searchable(q).split(/\s+/).filter(Boolean);
    return all.filter((a) => {
      if (filter !== "tous" && hasCode(a) !== (filter === "avec")) return false;
      const text = searchable(`${a.designation} ${a.productRef ?? ""} ${a.reference} ${a.barcode ?? ""}`);
      return words.every((w) => text.includes(w));
    });
  }, [all, q, filter]);
  const { visible, more } = useMore(rows, `${filter}|${q}`);

  // Un article archivé ou dont le code a été retiré depuis n'est plus dans la liste.
  const list = useMemo(() => {
    const byId = new Map(all.filter(hasCode).map((a) => [a.id, a]));
    return lines.flatMap(({ id, copies }) => {
      const article = byId.get(id);
      return article ? [{ article, copies, count: Number(copies) || 0, a4: ean13Modules(article.barcode) != null }] : [];
    });
  }, [all, lines]);
  const inList = new Set(list.map((l) => l.article.id));
  const rollOnly = list.filter((l) => !l.a4).length;
  const labels = list.filter((l) => format === "rouleau" || l.a4).flatMap((l) => Array<Coded>(l.count).fill(l.article));
  const sheets = Math.ceil(labels.length / LABELS_PER_SHEET);

  const add = (a: Coded) => setLines((l) => [...l.filter((x) => x.id !== a.id), { id: a.id, copies: "1" }]);
  const remove = (id: number) => setLines((l) => l.filter((x) => x.id !== id));

  // Un lecteur de codes tape le code puis Entrée : l'article va dans la liste.
  const scan = () => {
    const code = q.trim().toUpperCase();
    const found = all.filter(hasCode).find((a) => a.barcode.toUpperCase() === code);
    if (!found) return;
    if (!inList.has(found.id)) add(found);
    setQ("");
  };

  const create = async (a: Article) => {
    setCreating(a.id);
    try {
      const { code } = await api<{ code: string }>(`/articles/${a.id}/barcode/generate`, { body: {} });
      notify(`Code ${code} créé pour ${a.designation}.`);
    } catch (e) {
      notifyError(e);
    }
    // Aussi après un refus : un collègue vient peut-être de donner un code à cet article.
    await articles.reload();
    setCreating(null);
  };

  return (
    <div className="page">
      <PageHead title="Codes-barres" text="Cherchez un article, ajoutez-le à la liste, puis imprimez ses étiquettes." />
      {articles.error || !articles.data ? (
        <Waiting of={articles} />
      ) : (
        <>
          <div className="filters"><SearchBox label="Chercher un article ou scanner un code" value={q} onChange={setQ} onEnter={scan} /></div>
          <Tabs
            value={filter}
            onChange={setFilter}
            items={[
              { key: "tous", label: "Tous", count: all.length },
              { key: "avec", label: "Avec un code", count: withCode },
              { key: "sans", label: "Sans code", count: all.length - withCode },
            ]}
          />
          <div className="split split-list">
            <div className="card table-card">
              <table className="table" style={{ minWidth: 640 }}>
                <thead>
                  <tr><th scope="col" style={{ width: "45%" }}>Article</th><th scope="col">Code-barres</th><th scope="col"><span className="sr-only">Action</span></th></tr>
                </thead>
                <tbody>
                  {visible.map((a) => (
                    <tr key={a.id} className={inList.has(a.id) ? "sel" : ""}>
                      <th scope="row"><div className="name">{a.designation}</div><div className="ref">{refs(a.productRef, a.reference)}</div></th>
                      <td>{a.barcode ?? <span className="muted nowrap">Pas encore de code</span>}</td>
                      <td className="act">
                        {!hasCode(a) ? (
                          can("MANAGE_ARTICLES") && <Button variant="secondary" size="small" icon={<Plus size={18} aria-hidden />} onClick={() => create(a)} disabled={creating != null} label={`Créer un code pour ${a.designation}`}>Créer un code</Button>
                        ) : inList.has(a.id) ? (
                          <Button variant="secondary" size="small" icon={<Check size={18} aria-hidden />} onClick={() => remove(a.id)} label={`Retirer ${a.designation} de la liste`}>Dans la liste</Button>
                        ) : (
                          <Button variant="secondary" size="small" icon={<Plus size={18} aria-hidden />} onClick={() => add(a)} label={`Ajouter ${a.designation} à la liste`}>Ajouter</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 && <p className="empty">{q ? "Aucun article trouvé. Essayez un autre mot." : "Il n'y a pas d'article ici."}</p>}
              {more}
            </div>
            <section className="card print-list" aria-label="Étiquettes à imprimer">
              <div className="detail-head">
                <div>
                  <h2>Étiquettes à imprimer</h2>
                  <div className="small">
                    {plural(labels.length, "étiquette", "étiquettes")}
                    {format === "a4" && sheets > 0 && `, ${plural(sheets, "feuille A4", "feuilles A4")}`}
                  </div>
                </div>
                {list.length > 0 && <Button variant="secondary" size="small" onClick={() => setLines([])}>Vider</Button>}
              </div>
              {list.length === 0 ? (
                <p className="muted">La liste est vide. Ajoutez un article qui a un code-barres.</p>
              ) : (
                <div className="print-lines">
                  {list.map(({ article: a, copies }) => (
                    <div key={a.id} className="mini">
                      <div className="grow"><div className="name">{a.designation}</div><div className="ref">{a.barcode}</div></div>
                      <input
                        value={copies}
                        onChange={(e) => {
                          const value = e.target.value.replace(/\D/g, "").slice(0, 3);
                          setLines((l) => l.map((x) => (x.id === a.id ? { ...x, copies: value } : x)));
                        }}
                        inputMode="numeric"
                        aria-label={`Nombre d'étiquettes pour ${a.designation}`}
                      />
                      <CloseButton onClick={() => remove(a.id)} label={`Retirer ${a.designation} de la liste`} />
                    </div>
                  ))}
                </div>
              )}
              <Tabs value={format} onChange={setFormat} items={[{ key: "a4", label: "A4 (5 × 13)" }, { key: "rouleau", label: "Rouleau 58 mm" }]} />
              {format === "a4" && rollOnly > 0 && (
                <Message kind="warning">
                  {rollOnly > 1 ? `${rollOnly} articles ont un code` : "1 article a un code"} qui n&apos;est pas à 13 chiffres (EAN-13) : imprimez-{rollOnly > 1 ? "les" : "le"} sur le rouleau.
                </Message>
              )}
              <Button size="big" icon={<Printer size={22} aria-hidden />} onClick={() => setPrinting(true)} disabled={labels.length === 0}>
                Imprimer {labels.length > 0 && plural(labels.length, "étiquette", "étiquettes")}
              </Button>
              <p className="small">
                {format === "a4"
                  ? "65 étiquettes autocollantes de 38 × 21,2 mm par feuille. Imprimez à 100 %, sans ajuster à la page."
                  : "Dans la fenêtre suivante, choisissez l'imprimante d'étiquettes (rouleau de 58 mm)."}
              </p>
            </section>
          </div>
        </>
      )}
      {printing && (
        <PrintJob page={format === "a4" ? "size: A4 portrait; margin: 0;" : "margin: 0;"} onDone={() => setPrinting(false)}>
          {format === "a4" ? (
            <A4Sheets labels={labels.map((a) => ({ name: a.designation, code: a.barcode }))} />
          ) : (
            labels.map((a, i) => (
              <div key={i} className="print-label">
                <span className="label-name">{a.designation}</span>
                <span className="label-ref">{a.reference}</span>
                <BarcodeSvg value={a.barcode} height={30} />
              </div>
            ))
          )}
        </PrintJob>
      )}
    </div>
  );
}
