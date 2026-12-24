"use client";

import { History, Undo2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { Button, ConfirmDialog, EmptyState, Loading, ScreenScaffold, SectionCard, Select, TextField } from "@/components/ui";
import { api, newKey } from "@/lib/api";
import { formatDateTime, formatSigned } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import { MOVEMENT_LABELS, type Movement, type MovementType, type User } from "@/lib/types";

const PERIODS = [
  { key: "all", label: "Tout", days: null },
  { key: "today", label: "Aujourd'hui", days: 0 },
  { key: "7", label: "7 jours", days: 7 },
  { key: "30", label: "30 jours", days: 30 },
];

/** Historique de tous les mouvements, filtrable (HistoryScreen.kt), avec contrepassation. */
function HistoryContent() {
  const params = useSearchParams();
  const articleId = params.get("articleId");
  const { can, notify, notifyError } = useSession();
  const [type, setType] = useState("");
  const [period, setPeriod] = useState("all");
  const [userId, setUserId] = useState("");
  const [reversing, setReversing] = useState<Movement | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const users = useApi<User[]>(can("MANAGE_USERS") ? "/users" : null);

  const query = useMemo(() => {
    const q = new URLSearchParams({ limit: "500" });
    if (articleId) q.set("articleId", articleId);
    if (type) q.set("type", type);
    if (userId) q.set("userId", userId);
    const p = PERIODS.find((x) => x.key === period);
    if (p?.days != null) {
      const from = new Date();
      from.setHours(0, 0, 0, 0);
      from.setDate(from.getDate() - p.days);
      q.set("from", from.toISOString());
    }
    return `/movements?${q}`;
  }, [articleId, type, userId, period]);
  const { data, reload } = useApi<Movement[]>(query);

  const reverse = async () => {
    if (!reversing) return;
    setBusy(true);
    try {
      await api(`/movements/${reversing.id}/reverse`, { body: { reason, idempotencyKey: newKey() } });
      notify("Mouvement contrepassé.");
      setReversing(null);
      setReason("");
      await reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenScaffold title="Historique des mouvements" subtitle={articleId && data?.[0] ? `${data[0].articleReference} · ${data[0].articleDesignation}` : null} back>
      <SectionCard>
        <div className="grid-2">
          <Select label="Type" value={type} onChange={setType}>
            <option value="">Tous les types</option>
            {(Object.keys(MOVEMENT_LABELS) as MovementType[]).map((t) => (
              <option key={t} value={t}>{MOVEMENT_LABELS[t]}</option>
            ))}
          </Select>
          <Select label="Période" value={period} onChange={setPeriod}>
            {PERIODS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </Select>
          {users.data && (
            <Select label="Utilisateur" value={userId} onChange={setUserId}>
              <option value="">Tous les utilisateurs</option>
              {users.data.map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}
            </Select>
          )}
        </div>
      </SectionCard>
      {!data ? (
        <Loading />
      ) : data.length === 0 ? (
        <EmptyState icon={<History size={56} />} title="Aucun mouvement" text="Aucun mouvement pour ces filtres." />
      ) : (
        <SectionCard title={`${data.length} mouvement(s)`}>
          <div className="list">
            {data.map((m) => (
              <div key={m.id} className="list-item">
                <span className="grow">
                  <div className="list-title ellipsis">{m.typeLabel} · {m.articleDesignation}</div>
                  <div className="list-sub">
                    {formatDateTime(m.createdAt)} · {m.actorName} · {m.articleReference}
                    {m.serialNumber && ` · n° ${m.serialNumber}`}
                    {m.reason && ` · ${m.reason}`}
                    {m.referenceDocument && ` · doc ${m.referenceDocument}`}
                  </div>
                  <div className="list-sub">Solde {m.balanceBefore} → {m.balanceAfter}{m.reversedByMovementId ? " · contrepassé" : ""}</div>
                </span>
                <span className="qty">{formatSigned(m.quantityDelta)}</span>
                {can("REVERSE_MOVEMENT") && m.type !== "REVERSAL" && !m.reversedByMovementId && (
                  <Button variant="text" icon={<Undo2 size={18} />} onClick={() => setReversing(m)}>Contrepasser</Button>
                )}
              </div>
            ))}
          </div>
        </SectionCard>
      )}
      <ConfirmDialog
        open={!!reversing}
        title="Contrepasser ce mouvement ?"
        confirmLabel="Contrepasser"
        onConfirm={reverse}
        onCancel={() => setReversing(null)}
        busy={busy || !reason.trim()}
        danger
      >
        {reversing && <div>{reversing.typeLabel} · {reversing.articleDesignation} ({formatSigned(reversing.quantityDelta)}). Un mouvement inverse sera enregistré ; l&apos;original est conservé.</div>}
        <TextField label="Motif (obligatoire)" value={reason} onChange={setReason} autoFocus />
      </ConfirmDialog>
    </ScreenScaffold>
  );
}

export default function HistoryPage() {
  return (
    <Suspense fallback={<Loading />}>
      <HistoryContent />
    </Suspense>
  );
}
