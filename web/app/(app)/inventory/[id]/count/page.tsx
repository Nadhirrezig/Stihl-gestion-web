"use client";

import { Flag, Undo2 } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ConfirmDialog, MessageBanner, ScanInput, ScreenScaffold, SectionCard } from "@/components/ui";
import { api, newKey } from "@/lib/api";
import { useApi, useSession } from "@/lib/session";
import type { CountLine, ScanOutcome, Session } from "@/lib/types";

/**
 * Comptage « code-barres une fois, puis n° de série » (InventoryCountScreen.kt).
 * Chaque scan est enregistré sur le serveur immédiatement ; plusieurs personnes peuvent compter en même temps.
 */
export default function InventoryCountPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can, notify, notifyError } = useSession();
  const session = useApi<Session>(`/inventory/sessions/${id}`);
  const lines = useApi<CountLine[]>(`/inventory/sessions/${id}/lines`);
  const [current, setCurrent] = useState<{ id: number; reference: string; designation: string; counted: number } | null>(null);
  const [last, setLast] = useState<ScanOutcome | null>(null);
  const [unknown, setUnknown] = useState<string | null>(null);
  const [finish, setFinish] = useState(false);
  const [busy, setBusy] = useState(false);

  const counted = (lines.data ?? []).filter((l) => l.isCounted);
  const tone = (o: ScanOutcome) => (o.isAccepted || o.result === "ARTICLE_SELECTED" || o.result === "UNDO" ? "SUCCESS" : o.result === "DUPLICATE_SERIAL" ? "WARNING" : "ERROR");

  const apply = (o: ScanOutcome) => {
    setLast(o);
    if (o.selectsArticle && o.articleId) {
      setCurrent({ id: o.articleId, reference: o.articleReference ?? "", designation: o.articleDesignation ?? "", counted: o.countedQuantity ?? 0 });
    } else if (o.result === "UNDO" && current && o.articleId === current.id) {
      setCurrent({ ...current, counted: o.countedQuantity ?? 0 });
    }
    if (o.result === "UNKNOWN_CODE") setUnknown(o.rawValue);
    void lines.reload();
  };

  const scan = async (code: string) => {
    setBusy(true);
    try {
      apply(await api<ScanOutcome>(`/inventory/sessions/${id}/scan`, { body: { code, currentArticleId: current?.id ?? null, eventUuid: newKey() } }));
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    setBusy(true);
    try {
      apply(await api<ScanOutcome>(`/inventory/sessions/${id}/undo`, { body: {} }));
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const doFinish = async () => {
    try {
      await api(`/inventory/sessions/${id}/finish`, { body: {} });
      notify("Comptage terminé : vérifiez les écarts avant de valider.");
      router.replace(`/inventory/${id}/review`);
    } catch (e) {
      notifyError(e);
    }
  };

  const s = session.data;
  const locked = !!s && s.status !== "IN_PROGRESS";

  return (
    <ScreenScaffold title={`Comptage${s ? ` · ${s.reference}` : ""}`} subtitle={s?.statusLabel} back="/inventory" wide>
      {locked && <MessageBanner kind="WARNING" text="Le comptage est terminé pour cet inventaire." action={<Button variant="text" onClick={() => router.push(`/inventory/${id}/review`)}>Revue</Button>} />}
      <div className="grid-2">
        <div className="stack">
          <SectionCard>
            <ScanInput label={current ? "Scanner le n° de série de l'unité" : "Scanner le code-barres de l'article"} onScan={scan} disabled={locked || !can("INVENTORY_COUNT")} busy={busy} />
            <span className="muted">
              {current
                ? "Scannez chaque n° de série. Un autre code-barres change d'article ; un n° déjà compté n'est pas recompté."
                : "Scannez d'abord le code-barres (ou la référence) de l'article, puis le n° de série de chaque unité."}
            </span>
            {current && (
              <div className="banner banner-info">
                <span className="grow">
                  <div className="muted">Article en cours</div>
                  <div className="list-title">{current.designation}</div>
                  <div>{current.reference} · {current.counted} n° de série compté(s)</div>
                </span>
                <Button variant="text" onClick={() => setCurrent(null)}>Changer d&apos;article</Button>
              </div>
            )}
          </SectionCard>
          <SectionCard title="Dernier scan">
            {!last ? (
              <span className="muted">Aucun scan pour le moment.</span>
            ) : (
              <>
                <MessageBanner kind={tone(last)} text={last.message} />
                {last.articleDesignation && (
                  <>
                    <div className="list-title" style={{ fontSize: 20 }}>{last.articleDesignation}</div>
                    <div>{last.articleReference}</div>
                    <div className="big-number">Compté : {last.countedQuantity ?? 0}</div>
                  </>
                )}
              </>
            )}
          </SectionCard>
          <div className="grid-2">
            <Button variant="secondary" icon={<Undo2 size={20} />} onClick={undo} disabled={locked || busy}>Annuler le dernier scan</Button>
            <Button icon={<Flag size={20} />} onClick={() => setFinish(true)} disabled={locked}>Terminer le comptage</Button>
          </div>
        </div>
        <SectionCard title={`Articles comptés (${counted.length})`}>
          <div className="list">
            {counted.map((l) => (
              <div key={l.id} className="list-item">
                <span className="grow">
                  <div className="list-title ellipsis">{l.designation}</div>
                  <div className="list-sub">{l.reference}</div>
                </span>
                <span className="qty">{l.countedQuantity}</span>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>
      <ConfirmDialog open={!!unknown} title="Code inconnu" confirmLabel="Fermer" onConfirm={() => setUnknown(null)} onCancel={() => setUnknown(null)}>
        <div>« {unknown} » ne correspond à aucun article ni n° de série. Rien n&apos;a été compté.</div>
        {can("MANAGE_ARTICLES") && (
          <Button variant="secondary" onClick={() => window.open(`/articles/new?barcode=${encodeURIComponent(unknown ?? "")}`, "_blank")}>Créer l&apos;article (nouvel onglet)</Button>
        )}
      </ConfirmDialog>
      <ConfirmDialog open={finish} title="Terminer le comptage ?" confirmLabel="Terminer" onConfirm={doFinish} onCancel={() => setFinish(false)}>
        Vous passerez à la revue des écarts. Le comptage pourra être repris si besoin, tant que l&apos;inventaire n&apos;est pas validé.
      </ConfirmDialog>
    </ScreenScaffold>
  );
}
