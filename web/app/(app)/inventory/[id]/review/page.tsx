"use client";

import { useParams, useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Button, Chip, ConfirmDialog, Loading, MessageBanner, ScreenScaffold, SectionCard, Switch } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDateTime, formatSigned } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { CountLine, Session } from "@/lib/types";

const FILTERS = [
  { key: "diff", label: "Écarts" },
  { key: "uncounted", label: "Non comptés" },
  { key: "counted", label: "Comptés" },
  { key: "all", label: "Tous" },
] as const;

/** Revue des écarts, validation ou annulation (InventoryReviewScreen.kt). */
export default function InventoryReviewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { can, notify, notifyError } = useSession();
  const session = useApi<Session>(`/inventory/sessions/${id}`);
  const lines = useApi<CountLine[]>(`/inventory/sessions/${id}/lines`);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("diff");
  const [uncountedAsZero, setUncountedAsZero] = useState(false);
  const [dialog, setDialog] = useState<"post" | "cancel" | null>(null);
  const [busy, setBusy] = useState(false);

  const s = session.data;
  const all = lines.data ?? [];
  const effective = (l: CountLine) => (l.isCounted ? l.difference : uncountedAsZero ? -l.theoreticalQuantity : 0);
  const gains = all.reduce((acc, l) => acc + Math.max(effective(l), 0), 0);
  const losses = all.reduce((acc, l) => acc + Math.min(effective(l), 0), 0);
  const shown = useMemo(
    () =>
      all.filter((l) =>
        filter === "all" ? true : filter === "counted" ? l.isCounted : filter === "uncounted" ? !l.isCounted : effective(l) !== 0,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, filter, uncountedAsZero],
  );

  const act = async (path: string, body: unknown, message: string, then?: string) => {
    setBusy(true);
    try {
      await api(`/inventory/sessions/${id}/${path}`, { body });
      notify(message);
      setDialog(null);
      if (then) router.push(then);
      else await Promise.all([session.reload(), lines.reload()]);
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenScaffold title={`Revue · ${s?.reference ?? "Inventaire"}`} subtitle={s?.statusLabel} back="/inventory" wide>
      {!s ? (
        <Loading />
      ) : (
        <>
          <SectionCard title="Synthèse">
            <div>Démarré le {formatDateTime(s.startedAt)} par {s.startedByName}</div>
            {s.status === "POSTED" && <div>Validé le {formatDateTime(s.postedAt)} par {s.postedByName ?? "—"}</div>}
            {s.status === "CANCELLED" && <div>Annulé le {formatDateTime(s.cancelledAt)}</div>}
            <b>Articles comptés : {all.filter((l) => l.isCounted).length} / {all.length}</b>
            <div>Écarts : {formatSigned(gains)} / {formatSigned(losses)} unité(s)</div>
            {s.isActive && (
              <>
                <Switch label="Compter à zéro les articles non comptés" checked={uncountedAsZero} onChange={setUncountedAsZero} />
                {uncountedAsZero && <MessageBanner kind="WARNING" text="Tous les n° de série des articles non comptés seront sortis du stock à la validation." />}
                <div className="grid-kpi">
                  {s.status === "REVIEW" && can("INVENTORY_COUNT") && (
                    <Button variant="secondary" onClick={() => act("resume", {}, "Comptage repris.", `/inventory/${id}/count`)} disabled={busy}>Reprendre le comptage</Button>
                  )}
                  {s.status === "IN_PROGRESS" && can("INVENTORY_COUNT") && (
                    <Button variant="secondary" onClick={() => router.push(`/inventory/${id}/count`)}>Retour au comptage</Button>
                  )}
                  {s.status === "REVIEW" && can("INVENTORY_POST") && <Button onClick={() => setDialog("post")} disabled={busy}>Valider l&apos;inventaire</Button>}
                  {can("INVENTORY_CANCEL") && <Button variant="danger" onClick={() => setDialog("cancel")} disabled={busy}>Annuler l&apos;inventaire</Button>}
                </div>
                {s.status === "IN_PROGRESS" && <span className="muted">Terminez le comptage avant de valider l&apos;inventaire.</span>}
              </>
            )}
          </SectionCard>
          <div className="row">
            {FILTERS.map((f) => <Chip key={f.key} selected={filter === f.key} onClick={() => setFilter(f.key)}>{f.label}</Chip>)}
          </div>
          <SectionCard>
            {shown.length === 0 ? (
              <span className="muted">Aucune ligne pour ce filtre.</span>
            ) : (
              <table className="table">
                <thead>
                  <tr><th>Article</th><th className="num">Théorique</th><th className="num">Compté</th><th className="num">Écart</th></tr>
                </thead>
                <tbody>
                  {shown.map((l) => {
                    const d = effective(l);
                    return (
                      <tr key={l.id}>
                        <td><div className="list-title">{l.designation}</div><div className="list-sub">{l.reference}</div></td>
                        <td className="num">{l.theoreticalQuantity}</td>
                        <td className="num">{l.isCounted ? l.countedQuantity : <span className="muted">non compté</span>}</td>
                        <td className={`num ${d > 0 ? "diff-pos" : d < 0 ? "diff-neg" : ""}`}>{formatSigned(d)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </SectionCard>
        </>
      )}
      <ConfirmDialog open={dialog === "post"} title="Valider l'inventaire ?" confirmLabel="Valider" busy={busy} onCancel={() => setDialog(null)}
        onConfirm={() => act("post", { includeUncountedAsZero: uncountedAsZero }, "Inventaire validé : stock officiel ajusté.")}>
        Le stock officiel sera ajusté ({formatSigned(gains)} / {formatSigned(losses)}). L&apos;inventaire ne sera plus modifiable.
      </ConfirmDialog>
      <ConfirmDialog open={dialog === "cancel"} title="Annuler l'inventaire ?" confirmLabel="Annuler l'inventaire" danger busy={busy} onCancel={() => setDialog(null)}
        onConfirm={() => act("cancel", {}, "Inventaire annulé : aucun impact sur le stock.")}>
        Le comptage est conservé pour la traçabilité, mais le stock officiel ne change pas. Les entrées et sorties seront débloquées.
      </ConfirmDialog>
    </ScreenScaffold>
  );
}
