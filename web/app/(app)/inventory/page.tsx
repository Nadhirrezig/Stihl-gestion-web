"use client";

import { ClipboardCheck } from "lucide-react";
import { useState } from "react";
import { ExportButtons, type SheetColumn } from "@/components/Export";
import { Button, Dialog, Field, LinkButton, PageHead, SESSION_WORDS, SessionTag, Waiting } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, plural } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { Session } from "@/lib/types";

const COLUMNS: SheetColumn<Session>[] = [
  { label: "Numéro", value: (s) => s.reference, width: 13 },
  { label: "Date", value: (s) => new Date(s.startedAt), width: 18 },
  { label: "Fait par", value: (s) => s.startedByName, width: 22 },
  { label: "Articles comptés", value: (s) => s.counts?.counted ?? 0, width: 17 },
  { label: "Articles en tout", value: (s) => s.counts?.articles ?? 0, width: 16 },
  { label: "Écarts", value: (s) => s.counts?.differences ?? 0, width: 10 },
  { label: "État", value: (s) => SESSION_WORDS[s.status].label, width: 14 },
  { label: "Note", value: (s) => s.notes, width: 30, excelOnly: true },
];

/** Tous les inventaires. Le comptage se fait sur la tablette ; ici on regarde, on vérifie et on valide. */
export default function InventoriesPage() {
  const { can, notify, notifyError } = useSession();
  const sessions = useApi<Session[]>("/inventory/sessions?counts=true", { live: true });
  const [starting, setStarting] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const list = sessions.data;
  const active = list?.find((s) => s.isActive);

  const start = async () => {
    setBusy(true);
    try {
      await api("/inventory/sessions", { body: { notes: notes.trim() || null } });
      notify("Inventaire commencé. Comptez maintenant avec la tablette.");
      setStarting(false);
      setNotes("");
      await sessions.reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <PageHead title="Inventaires">
        <ExportButtons title="Liste des inventaires" file="inventaires" columns={COLUMNS} rows={list ?? []} />
        {list && !active && can("INVENTORY_START") && (
          <Button icon={<ClipboardCheck size={20} aria-hidden />} onClick={() => setStarting(true)}>Commencer un inventaire</Button>
        )}
      </PageHead>
      {sessions.error || !list ? (
        <Waiting of={sessions} />
      ) : (
        <>
          {active && <ActiveSession session={active} />}
          {list.length === 0 ? (
            <div className="card"><p className="empty">Il n&apos;y a pas encore d&apos;inventaire.</p></div>
          ) : (
            <div className="card table-card">
              <table className="table" style={{ minWidth: 900 }}>
                <thead>
                  <tr>
                    <th scope="col">Numéro</th>
                    <th scope="col">Date</th>
                    <th scope="col">Fait par</th>
                    <th scope="col" style={{ width: "24%" }}>Articles comptés</th>
                    <th scope="col">Écarts</th>
                    <th scope="col">État</th>
                    <th scope="col"><span className="sr-only">Ouvrir</span></th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((s) => {
                    const { articles, counted, differences } = s.counts ?? { articles: 0, counted: 0, differences: 0 };
                    return (
                      <tr key={s.id}>
                        <th scope="row" className="name nowrap">{s.reference}</th>
                        <td className="nowrap">{formatDate(s.startedAt)}</td>
                        <td>{s.startedByName}</td>
                        <td>
                          {plural(counted, "article", "articles")} sur {articles}
                          <div className="bar" aria-hidden><div style={{ width: `${articles ? (100 * counted) / articles : 0}%` }} /></div>
                        </td>
                        <td className="nowrap"><b>{differences ? plural(differences, "écart", "écarts") : "Aucun"}</b></td>
                        <td><SessionTag status={s.status} /></td>
                        <td className="act"><LinkButton variant="secondary" size="small" href={`/inventory/${s.id}`} label={`Voir ${s.reference}`}>Voir</LinkButton></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="muted">
            Le comptage se fait avec la tablette.
            {active && ` Un nouvel inventaire peut commencer quand ${active.reference} est validé ou annulé.`}
          </p>
        </>
      )}
      {starting && (
        <Dialog title="Commencer un inventaire ?" onClose={() => setStarting(false)} confirm={{ label: "Oui, commencer", onClick: start, disabled: busy }}>
          <p>Vous compterez tous les articles avec la tablette. Pendant ce temps, personne ne peut faire d&apos;entrée ni de sortie.</p>
          <Field label="Note (facultatif)"><input value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={200} /></Field>
        </Dialog>
      )}
    </div>
  );
}

function ActiveSession({ session: s }: { session: Session }) {
  const { can } = useSession();
  const n = s.counts?.differences ?? 0;
  const review = s.status === "REVIEW";
  return (
    <section className="call">
      <div>
        <h2>{review ? "Le comptage est fini. Il faut le vérifier." : "Un comptage est en cours sur la tablette."}</h2>
        <p>
          {s.reference} : {review
            ? n === 0 ? "tous les articles comptés ont le bon nombre." : n === 1 ? "1 article n'a pas le bon nombre." : `${n} articles n'ont pas le bon nombre.`
            : `${plural(s.counts?.counted ?? 0, "article compté", "articles comptés")} sur ${s.counts?.articles ?? 0}. Les entrées et sorties sont bloquées.`}
        </p>
      </div>
      <LinkButton size="big" href={`/inventory/${s.id}`}>{review && can("INVENTORY_POST") ? "Vérifier maintenant" : "Voir"}</LinkButton>
    </section>
  );
}
