"use client";

import { PackageSearch, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Button, Chip, EmptyState, Loading, ScreenScaffold, SectionCard, Select, StockStatusBadge, Switch, TextField } from "@/components/ui";
import { useApi, useSession } from "@/lib/session";
import type { Article, Category, StockStatus } from "@/lib/types";

/** Liste des articles : recherche, filtres d'état, catégorie, archivés (ArticleListScreen.kt). */
export default function ArticlesPage() {
  const router = useRouter();
  const { can } = useSession();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [status, setStatus] = useState<StockStatus | null>(null);
  const [archived, setArchived] = useState(false);
  const [categoryId, setCategoryId] = useState("");
  const [sort, setSort] = useState("designation");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const path = useMemo(() => {
    const p = new URLSearchParams();
    if (debounced.trim()) p.set("q", debounced.trim());
    if (archived) p.set("includeArchived", "true");
    if (categoryId) p.set("categoryId", categoryId);
    return `/articles?${p}`;
  }, [debounced, archived, categoryId]);
  const { data } = useApi<Article[]>(path);
  const categories = useApi<Category[]>("/categories?includeInactive=false");

  const rows = useMemo(() => {
    const list = (data ?? []).filter((a) => !status || a.stockStatus === status);
    const sorted = [...list];
    if (sort === "reference") sorted.sort((a, b) => a.reference.localeCompare(b.reference));
    if (sort === "stock") sorted.sort((a, b) => a.currentQuantity - b.currentQuantity);
    return sorted;
  }, [data, status, sort]);

  return (
    <ScreenScaffold
      title="Articles"
      subtitle={data ? `${rows.length} article(s)` : null}
      actions={can("MANAGE_ARTICLES") ? <Button icon={<Plus size={20} />} onClick={() => router.push("/articles/new")}>Nouvel article</Button> : undefined}
    >
      <SectionCard>
        <TextField label="Rechercher : référence, désignation ou code-barres" value={q} onChange={setQ} autoFocus />
        <div className="row">
          <Chip selected={status === null} onClick={() => setStatus(null)}>Tous</Chip>
          <Chip selected={status === "NORMAL"} onClick={() => setStatus("NORMAL")}>Normal</Chip>
          <Chip selected={status === "LOW"} onClick={() => setStatus("LOW")}>Stock faible</Chip>
          <Chip selected={status === "OUT"} onClick={() => setStatus("OUT")}>Rupture</Chip>
        </div>
        <div className="grid-2">
          <Select label="Catégorie" value={categoryId} onChange={setCategoryId}>
            <option value="">Toutes les catégories</option>
            {categories.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select label="Tri" value={sort} onChange={setSort}>
            <option value="designation">Désignation</option>
            <option value="reference">Référence</option>
            <option value="stock">Stock (croissant)</option>
          </Select>
        </div>
        <Switch label="Inclure les archivés" checked={archived} onChange={setArchived} />
      </SectionCard>
      {!data ? (
        <Loading />
      ) : rows.length === 0 ? (
        <EmptyState icon={<PackageSearch size={56} />} title="Aucun article" text={q ? "Aucun résultat pour cette recherche." : "Créez votre premier article."} />
      ) : (
        <SectionCard>
          <div className="list">
            {rows.map((a) => (
              <Link key={a.id} href={`/articles/${a.id}`} className="list-item">
                <span className="grow">
                  <div className="list-title ellipsis">{a.designation}</div>
                  <div className="list-sub">
                    {a.reference}
                    {a.categoryName && ` · ${a.categoryName}`}
                    {a.barcode && ` · ${a.barcode}`}
                    {!a.isActive && " · Archivé"}
                  </div>
                </span>
                <span className="qty">{a.currentQuantity}</span>
                <StockStatusBadge status={a.stockStatus} />
              </Link>
            ))}
          </div>
        </SectionCard>
      )}
    </ScreenScaffold>
  );
}
