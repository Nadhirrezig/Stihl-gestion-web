"use client";

import { ClipboardCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, ConfirmDialog, Loading, ScreenScaffold, SectionCard, TextField } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { Session } from "@/lib/types";

/** Inventaire physique : session en cours, démarrage, sessions précédentes (InventoryHomeScreen.kt). */
export default function InventoryHomePage() {
  const router = useRouter();
  const { can, notifyError } = useSession();
  const { data: sessions } = useApi<Session[]>("/inventory/sessions");
  const [notes, setNotes] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = sessions?.find((s) => s.isActive);

  const start = async () => {
    setBusy(true);
    try {
      const { id } = await api<{ id: number }>("/inventory/sessions", { body: { notes: notes || null } });
      router.push(`/inventory/${id}/count`);
    } catch (e) {
      notifyError(e);
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenScaffold title="Inventaire physique">
      {!sessions ? (
        <Loading />
      ) : (
        <>
          {active ? (
            <SectionCard title={`Inventaire en cours : ${active.reference}`}>
              <div>Démarré le {formatDateTime(active.startedAt)} par {active.startedByName}</div>
              <b>État : {active.statusLabel}</b>
              {active.notes && <div className="muted">{active.notes}</div>}
              <div className="grid-2">
                {active.status === "IN_PROGRESS" && can("INVENTORY_COUNT") && (
                  <Button onClick={() => router.push(`/inventory/${active.id}/count`)}>Reprendre le comptage</Button>
                )}
                <Button variant="secondary" onClick={() => router.push(`/inventory/${active.id}/review`)}>Revue des écarts</Button>
              </div>
            </SectionCard>
          ) : can("INVENTORY_START") ? (
            <SectionCard title="Nouvel inventaire complet">
              <div>• Le stock théorique de chaque article est photographié au démarrage.</div>
              <div>• Scannez les articles dans n&apos;importe quel ordre : chaque article a son propre compteur.</div>
              <div>• Le stock officiel ne change qu&apos;à la validation finale, après revue des écarts.</div>
              <div>• Les entrées et sorties sont bloquées jusqu&apos;à la validation ou l&apos;annulation.</div>
              <TextField label="Note (facultative)" value={notes} onChange={setNotes} />
              <Button icon={<ClipboardCheck size={20} />} onClick={() => setConfirm(true)}>Démarrer l&apos;inventaire</Button>
            </SectionCard>
          ) : (
            <SectionCard><span className="muted">Aucun inventaire en cours.</span></SectionCard>
          )}
          <h3 style={{ fontSize: 18 }}>Inventaires précédents</h3>
          <SectionCard>
            {sessions.filter((s) => !s.isActive).length === 0 && <span className="muted">Aucun inventaire clôturé.</span>}
            <div className="list">
              {sessions.filter((s) => !s.isActive).map((s) => (
                <Link key={s.id} href={`/inventory/${s.id}/review`} className="list-item">
                  <span className="grow">
                    <div className="list-title">{s.reference}</div>
                    <div className="list-sub">{s.statusLabel} · {formatDateTime(s.postedAt ?? s.cancelledAt ?? s.startedAt)} · {s.postedByName ?? s.startedByName}</div>
                  </span>
                </Link>
              ))}
            </div>
          </SectionCard>
        </>
      )}
      <ConfirmDialog open={confirm} title="Démarrer l'inventaire ?" confirmLabel="Démarrer" onConfirm={start} onCancel={() => setConfirm(false)} busy={busy}>
        Les entrées et sorties seront bloquées pour tous les utilisateurs jusqu&apos;à la validation ou l&apos;annulation de l&apos;inventaire.
      </ConfirmDialog>
    </ScreenScaffold>
  );
}
