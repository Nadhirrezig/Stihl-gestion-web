"use client";

import { Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { ArticlePanel } from "@/components/ArticlePanel";
import { BarcodeCsvButton } from "@/components/BarcodeCsv";
import { ExportButtons, type SheetColumn } from "@/components/Export";
import { LinkButton, PageHead, SearchBox, STOCK_WORDS, StockTag, Tabs, useMore, Waiting } from "@/components/ui";
import { searchable } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { Article } from "@/lib/types";

type Filter = "tous" | "bientot-fini" | "plus-de-stock" | "archives";
type SortKey = "name" | "ref" | "category" | "stock";

const COLUMNS: SheetColumn<Article>[] = [
  { label: "Ref°", value: (a) => a.productRef, width: 20, nowrap: true },
  { label: "Numéro", value: (a) => a.reference, width: 14, nowrap: true },
  { label: "Article", value: (a) => a.designation, width: 42 },
  { label: "Catégorie", value: (a) => a.categoryName, width: 26 },
  { label: "Stock", value: (a) => a.currentQuantity, width: 10 },
  { label: "Alerte à partir de", value: (a) => a.minimumQuantity, width: 18, excelOnly: true },
  { label: "État", value: (a) => (a.isActive ? STOCK_WORDS[a.stockStatus].label : "Archivé"), width: 16 },
  { label: "Code-barres", value: (a) => a.barcode, width: 20, excelOnly: true },
];

const FILTER_TITLES: Record<Filter, string | undefined> = {
  tous: undefined,
  "bientot-fini": "Bientôt fini",
  "plus-de-stock": "Plus de stock",
  archives: "Archivés",
};

const matches: Record<Filter, (a: Article) => boolean> = {
  tous: (a) => a.isActive,
  "bientot-fini": (a) => a.isActive && a.stockStatus === "LOW",
  "plus-de-stock": (a) => a.isActive && a.stockStatus === "OUT",
  archives: (a) => !a.isActive,
};

/** Liste des articles, avec la fiche de l'article choisi à côté. */
function Articles() {
  const params = useSearchParams();
  const { can } = useSession();
  const etat = params.get("etat") as Filter | null;
  const filter: Filter = etat && etat in matches ? etat : "tous";
  const openId = Number(params.get("article")) || null;
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const articles = useApi<Article[]>("/articles?includeArchived=true&limit=10000", { live: true });

  // Le filtre et l'article ouvert sont dans l'adresse : on les retrouve en revenant sur la page.
  const go = (next: { etat?: Filter; article?: number | null }) => {
    const p = new URLSearchParams(params);
    if (next.etat) p.set("etat", next.etat);
    if (next.article) p.set("article", String(next.article));
    if (next.article === null) p.delete("article");
    if (p.get("etat") === "tous") p.delete("etat");
    window.history.replaceState(null, "", p.size ? `/articles?${p}` : "/articles");
  };

  // Recherche par n° de série : seul le serveur les connaît tous.
  const [bySerial, setBySerial] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setBySerial(q.trim().length >= 3 ? q.trim() : ""), 300);
    return () => clearTimeout(timer);
  }, [q]);
  const serialHits = useApi<Article[]>(bySerial ? `/articles?includeArchived=true&q=${encodeURIComponent(bySerial)}` : null);

  const categories = useMemo(
    () => [...new Set((articles.data ?? []).map((a) => a.categoryName).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, "fr")),
    [articles.data],
  );
  const found = useMemo(() => {
    const words = searchable(q).split(/\s+/).filter(Boolean);
    const hits = new Set(bySerial && bySerial === q.trim() ? serialHits.data?.map((a) => a.id) : []);
    return (articles.data ?? []).filter((a) => {
      if (category && a.categoryName !== category) return false;
      const text = searchable(`${a.designation} ${a.productRef ?? ""} ${a.reference} ${a.barcode ?? ""}`);
      return words.every((w) => text.includes(w)) || hits.has(a.id);
    });
  }, [articles.data, q, category, bySerial, serialHits.data]);
  const rows = useMemo(() => {
    const text = (a: Article) => (sort.key === "category" ? (a.categoryName ?? "") : sort.key === "ref" ? (a.productRef ?? "") : a.designation);
    return found
      .filter(matches[filter])
      .sort((a, b) => sort.dir * (sort.key === "stock" ? a.currentQuantity - b.currentQuantity : text(a).localeCompare(text(b), "fr")) || a.designation.localeCompare(b.designation, "fr"));
  }, [found, filter, sort]);
  const { visible, more } = useMore(rows, `${q}|${category}|${filter}`);

  const count = (f: Filter) => found.filter(matches[f]).length;
  const archived = (articles.data ?? []).some((a) => !a.isActive);
  const sortHead = (key: SortKey, label: string, num = false) => (
    <th scope="col" className="sort" aria-sort={sort.key === key ? (sort.dir > 0 ? "ascending" : "descending") : "none"}>
      <button type="button" className="sort-btn" style={num ? { justifyContent: "flex-end" } : undefined} onClick={() => setSort({ key, dir: sort.key === key && sort.dir === 1 ? -1 : 1 })}>
        {label}<i aria-hidden>{sort.key === key ? (sort.dir > 0 ? "▲" : "▼") : ""}</i>
      </button>
    </th>
  );
  const detail = [FILTER_TITLES[filter], category, q.trim() && `recherche « ${q.trim()} »`].filter(Boolean).join(" · ");

  return (
    <div className="page">
      <PageHead title="Articles">
        <ExportButtons title="Liste des articles" detail={detail} file="articles" columns={COLUMNS} rows={rows} />
        <BarcodeCsvButton articles={articles.data} />
        {can("MANAGE_ARTICLES") && <LinkButton href="/articles/new" icon={<Plus size={20} aria-hidden />}>Nouvel article</LinkButton>}
      </PageHead>
      <div className="filters">
        <SearchBox label="Chercher un article" value={q} onChange={setQ} />
        {categories.length > 0 && (
          <select aria-label="Catégorie" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Toutes les catégories</option>
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
        )}
      </div>
      <Tabs
        value={filter}
        onChange={(f) => go({ etat: f })}
        items={[
          { key: "tous", label: "Tous", count: count("tous") },
          { key: "bientot-fini", label: "Bientôt fini", count: count("bientot-fini") },
          { key: "plus-de-stock", label: "Plus de stock", count: count("plus-de-stock") },
          ...(archived || filter === "archives" ? [{ key: "archives" as const, label: "Archivés", count: count("archives") }] : []),
        ]}
      />
      {articles.error || !articles.data ? (
        <Waiting of={articles} />
      ) : (
        <div className="split">
          <div className="card table-card">
            <table className="table" style={{ minWidth: 720 }}>
              <thead>
                <tr>
                  {sortHead("name", "Article")}
                  {sortHead("ref", "Ref°")}
                  {sortHead("category", "Catégorie")}
                  {sortHead("stock", "Stock", true)}
                  <th scope="col">État</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((a) => (
                  <tr key={a.id} className={`pick ${a.id === openId ? "sel" : ""}`} onClick={() => go({ article: a.id })}>
                    <th scope="row">
                      <button type="button" className="name" aria-expanded={a.id === openId}>{a.designation}</button>
                      <div className="ref">{a.reference}</div>
                    </th>
                    <td className="nowrap">{a.productRef ?? "–"}</td>
                    <td>{a.categoryName ?? "–"}</td>
                    <td className="num" style={{ paddingRight: 34 }}>{a.currentQuantity}</td>
                    <td><StockTag status={a.stockStatus} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && (
              <p className="empty">
                {articles.data.length === 0
                  ? "Il n'y a pas encore d'article."
                  : q || category
                    ? "Aucun article trouvé. Essayez un autre mot."
                    : filter === "tous" ? "Aucun article." : `Aucun article dans « ${FILTER_TITLES[filter]} ».`}
              </p>
            )}
            {more}
          </div>
          {openId && <ArticlePanel key={openId} id={openId} onClose={() => go({ article: null })} />}
        </div>
      )}
    </div>
  );
}

export default function ArticlesPage() {
  return <Suspense><Articles /></Suspense>;
}
