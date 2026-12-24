"use client";

import { Archive, ArchiveRestore, ArrowDownToLine, ArrowUpFromLine, List, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ConfirmDialog, InfoRow, Loading, MessageBanner, ScanInput, ScreenScaffold, SectionCard, StockStatusBadge } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { Article } from "@/lib/types";

const SERIAL_LABELS = { IN_STOCK: "En stock", OUT_OF_STOCK: "Sorti", RETIRED: "Retiré" } as const;

/** Fiche article (ArticleDetailScreen.kt). */
export default function ArticleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can, notify, notifyError } = useSession();
  const { data: article, error, reload } = useApi<Article>(`/articles/${id}`);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [addBarcode, setAddBarcode] = useState(false);
  const [removeBarcode, setRemoveBarcode] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try {
      await work();
      notify(message);
      await reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
      setConfirmArchive(false);
      setAddBarcode(false);
      setRemoveBarcode(false);
    }
  };

  const serials = article?.serials ?? [];
  const inStock = serials.filter((s) => s.status === "IN_STOCK").length;
  const canMove = can("STOCK_MOVEMENT") && article?.isActive;

  return (
    <ScreenScaffold
      title={article?.designation ?? "Fiche article"}
      subtitle={article?.reference}
      back
      actions={can("MANAGE_ARTICLES") && article ? (
        <button className="icon-btn" aria-label="Modifier" title="Modifier" onClick={() => router.push(`/articles/${id}/edit`)}>
          <Pencil size={22} />
        </button>
      ) : undefined}
    >
      {error && <MessageBanner kind="ERROR" text={error.message} />}
      {!article ? (
        !error && <Loading />
      ) : (
        <>
          <SectionCard>
            <div className="row">
              <div className="grow">
                <h2 style={{ fontSize: 22 }}>{article.designation}</h2>
                <div style={{ fontSize: 16 }}>{article.reference}</div>
                {article.categoryName && <div className="muted">{article.categoryName}</div>}
              </div>
              {!article.isActive && <span className="badge badge-neutral">Archivé</span>}
              <StockStatusBadge status={article.stockStatus} />
            </div>
          </SectionCard>
          <div className="grid-2">
            <SectionCard title="Quantités">
              <InfoRow label="Stock actuel" value={<span className="big-number">{article.currentQuantity}</span>} />
              <InfoRow label="Stock minimum (seuil d'alerte)" value={article.minimumQuantity} />
              <InfoRow label="Stock initial" value={article.initialQuantity} />
            </SectionCard>
            <SectionCard title="Dates">
              <InfoRow label="Créé le" value={formatDateTime(article.createdAt)} />
              <InfoRow label="Modifié le" value={formatDateTime(article.updatedAt)} />
              <InfoRow label="Dernier mouvement" value={formatDateTime(article.lastStockMovementAt)} />
            </SectionCard>
          </div>
          <SectionCard title="Opérations">
            {canMove && (
              <div className="grid-kpi">
                <Button icon={<ArrowDownToLine size={20} />} onClick={() => router.push(`/movement?articleId=${article.id}&type=STOCK_IN`)}>Entrée</Button>
                <Button icon={<ArrowUpFromLine size={20} />} onClick={() => router.push(`/movement?articleId=${article.id}&type=STOCK_OUT`)}>Sortie</Button>
                <Button variant="secondary" icon={<RotateCcw size={20} />} onClick={() => router.push(`/movement?articleId=${article.id}&type=RETURN_IN`)}>Retour</Button>
                <Button variant="secondary" icon={<List size={20} />} onClick={() => router.push(`/history?articleId=${article.id}`)}>Historique</Button>
              </div>
            )}
            {!canMove && <Button variant="secondary" icon={<List size={20} />} onClick={() => router.push(`/history?articleId=${article.id}`)}>Historique</Button>}
            {can("ARCHIVE_ARTICLES") && (
              <Button
                variant="secondary"
                icon={article.isActive ? <Archive size={20} /> : <ArchiveRestore size={20} />}
                onClick={() => (article.isActive ? setConfirmArchive(true) : run(() => api(`/articles/${id}/archive`, { body: { archived: false } }), "Article réactivé."))}
                disabled={busy}
              >
                {article.isActive ? "Archiver" : "Réactiver"}
              </Button>
            )}
          </SectionCard>
          <SectionCard
            title="Code-barres"
            actions={can("MANAGE_ARTICLES") && !article.barcode ? <Button variant="text" icon={<Plus size={18} />} onClick={() => setAddBarcode(true)}>Ajouter</Button> : undefined}
          >
            {!article.barcode ? (
              <span className="muted">Aucun code-barres (un seul par article).</span>
            ) : (
              <div className="row">
                <span className="grow mono" style={{ fontSize: 18 }}>{article.barcode}</span>
                {can("MANAGE_ARTICLES") && (
                  <button className="icon-btn" aria-label="Retirer le code-barres" onClick={() => setRemoveBarcode(true)}>
                    <Trash2 size={20} />
                  </button>
                )}
              </div>
            )}
          </SectionCard>
          <SectionCard title={`Numéros de série (${inStock} en stock / ${serials.length})`}>
            <span className="muted">Chaque unité est suivie par son n° de série. Les unités sorties restent visibles pour la traçabilité.</span>
            <div className="list">
              {serials.map((s) => (
                <div key={s.id} className="list-item">
                  <span className="grow strong mono">{s.value}</span>
                  <span className={`badge ${s.status === "IN_STOCK" ? "badge-normal" : "badge-neutral"}`}>{SERIAL_LABELS[s.status]}</span>
                </div>
              ))}
            </div>
          </SectionCard>
        </>
      )}
      <ConfirmDialog
        open={confirmArchive}
        title="Archiver l'article ?"
        confirmLabel="Archiver"
        busy={busy}
        onCancel={() => setConfirmArchive(false)}
        onConfirm={() => run(() => api(`/articles/${id}/archive`, { body: { archived: true } }), "Article archivé.")}
      >
        L&apos;article n&apos;apparaîtra plus dans les listes ni dans les inventaires. Rien n&apos;est supprimé : vous pourrez le réactiver.
      </ConfirmDialog>
      <ConfirmDialog open={addBarcode} title="Ajouter un code-barres" confirmLabel="Fermer" onConfirm={() => setAddBarcode(false)} onCancel={() => setAddBarcode(false)}>
        <ScanInput label="Code-barres" onScan={(code) => run(() => api(`/articles/${id}/barcode`, { body: { value: code } }), "Code-barres ajouté.")} busy={busy} />
      </ConfirmDialog>
      <ConfirmDialog
        open={removeBarcode}
        title="Retirer ce code-barres ?"
        confirmLabel="Retirer"
        danger
        busy={busy}
        onCancel={() => setRemoveBarcode(false)}
        onConfirm={() => run(() => api(`/barcodes/${article?.barcodeId}`, { method: "DELETE" }), "Code-barres retiré.")}
      >
        {article?.barcode}
      </ConfirmDialog>
    </ScreenScaffold>
  );
}
