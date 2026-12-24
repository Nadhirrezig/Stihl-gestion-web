"use client";

import { History, Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CloseButton, LinkButton, StockTag, Tag, Waiting } from "@/components/ui";
import { formatDate, formatSigned, groupMovements, MOVEMENT_WORDS, refs } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { Article, Movement } from "@/lib/types";

const RECENT = 60;
const SERIALS = 6;

/** Fiche d'un article, à côté de la liste (par-dessus sur un petit écran). */
export function ArticlePanel({ id, onClose }: { id: number; onClose: () => void }) {
  const { can } = useSession();
  const article = useApi<Article>(`/articles/${id}`, { live: true });
  const movements = useApi<Movement[]>(`/movements?articleId=${id}&limit=${RECENT + 1}`, { live: true });
  const [allSerials, setAllSerials] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const a = article.data;
  const serials = (a?.serials ?? []).filter((s) => s.status === "IN_STOCK");
  const recent = groupMovements(movements.data ?? [], RECENT).slice(0, 3);

  return (
    <section className="card detail" aria-label="Détail de l'article">
      <div className="detail-head">
        <div>
          <h2>{a?.designation ?? "Article"}</h2>
          <div className="small">{a && refs(a.productRef, a.reference)}</div>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      {article.error || !a ? (
        <Waiting of={article} />
      ) : (
        <>
          {!a.isActive && <div><Tag tone="grey">Archivé</Tag></div>}
          <div className="big">
            <div><strong>{a.currentQuantity}</strong>en stock</div>
            <StockTag status={a.stockStatus} />
          </div>
          <dl className="facts">
            <div><dt>Ref°</dt><dd>{a.productRef ?? "–"}</dd></div>
            <div><dt>Alerte à partir de</dt><dd>{a.minimumQuantity}</dd></div>
            <div><dt>Catégorie</dt><dd>{a.categoryName ?? "–"}</dd></div>
            {a.trackSerials && <div><dt>N° de série</dt><dd>Un par pièce</dd></div>}
            <div><dt>Code-barres</dt><dd>{a.barcode ?? "Pas de code-barres"}</dd></div>
          </dl>
          {recent.length > 0 && (
            <div>
              <h3 style={{ marginBottom: 8 }}>Derniers mouvements</h3>
              {recent.map((m) => (
                <div key={m.key} className="mini">
                  <div>
                    <b>{MOVEMENT_WORDS[m.type]}</b>
                    <div className="small">{formatDate(m.createdAt)}, {m.actorName}</div>
                  </div>
                  <strong>{formatSigned(m.delta)}</strong>
                </div>
              ))}
            </div>
          )}
          {serials.length > 0 && (
            <div>
              <h3 style={{ marginBottom: 8 }}>Numéros de série en stock</h3>
              <div className="serials">
                {(allSerials ? serials : serials.slice(0, SERIALS)).map((s) => <span key={s.id} className="serial">{s.value}</span>)}
                {!allSerials && serials.length > SERIALS && (
                  <button type="button" className="serial" onClick={() => setAllSerials(true)}>
                    + {serials.length - SERIALS} {serials.length - SERIALS > 1 ? "autres" : "autre"}
                  </button>
                )}
              </div>
            </div>
          )}
          <div className="actions">
            {(can("MANAGE_ARTICLES") || can("ARCHIVE_ARTICLES")) && (
              <LinkButton variant="secondary" href={`/articles/${id}/edit`} icon={<Pencil size={20} aria-hidden />}>Modifier</LinkButton>
            )}
            <LinkButton variant="secondary" href={`/history?articleId=${id}`} icon={<History size={20} aria-hidden />}>Historique</LinkButton>
          </div>
        </>
      )}
    </section>
  );
}
