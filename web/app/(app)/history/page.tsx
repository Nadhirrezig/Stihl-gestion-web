"use client";

import { Undo2, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { ExportButtons, type SheetColumn } from "@/components/Export";
import { Button, Dialog, Field, Message, PageHead, SearchBox, Tabs, Tag, useMore, Waiting } from "@/components/ui";
import { api, ApiError, newKey } from "@/lib/api";
import { formatDateTime, formatNumber, formatSigned, groupMovements, MOVEMENT_WORDS, plural, refs, searchable, type Operation } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { Article, LoginEntry, Movement, MovementType, User } from "@/lib/types";

type Period = "tout" | "jour" | "semaine" | "mois";
const DAYS: Record<Period, number | null> = { tout: null, jour: 0, semaine: 7, mois: 30 };
const PERIOD_WORDS: Record<Period, string> = { tout: "Tout", jour: "Aujourd'hui", semaine: "7 derniers jours", mois: "30 derniers jours" };
/** Le serveur donne 2000 mouvements au plus : on en demande un de plus que la limite pour savoir s'il en reste. */
const LIMIT = 1999;

const serialsOf = (o: Operation) => o.movements.map((m) => m.serialNumber).filter(Boolean).join(", ");

const COLUMNS: SheetColumn<Operation>[] = [
  { label: "Date", value: (o) => new Date(o.createdAt), width: 18 },
  { label: "Quoi", value: (o) => MOVEMENT_WORDS[o.type], width: 22 },
  { label: "Ref°", value: (o) => o.articleProductRef, width: 20, nowrap: true },
  { label: "Numéro", value: (o) => o.articleReference, width: 14, excelOnly: true },
  { label: "Article", value: (o) => o.articleDesignation, width: 42 },
  { label: "Nombre", value: (o) => o.delta, width: 10, signed: true },
  { label: "Stock après", value: (o) => o.balanceAfter, width: 13 },
  { label: "Par", value: (o) => o.actorName, width: 20 },
  { label: "Raison", value: (o) => o.reason, width: 34, excelOnly: true },
  { label: "Document", value: (o) => o.referenceDocument, width: 20, excelOnly: true },
  { label: "Numéros de série", value: serialsOf, width: 44, excelOnly: true },
];

/** Tout ce qui est entré et sorti du stock ; une erreur se corrige en annulant la ligne concernée. */
function HistoryContent() {
  const router = useRouter();
  const articleId = useSearchParams().get("articleId");
  const { can } = useSession();
  const [period, setPeriod] = useState<Period>("tout");
  const [type, setType] = useState("");
  const [userId, setUserId] = useState("");
  const [q, setQ] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const isAdmin = can("MANAGE_USERS");
  // La liste complète des comptes est réservée à l'administrateur ; les autres voient les noms de la connexion.
  const allUsers = useApi<User[]>(isAdmin ? "/users" : null);
  const loginUsers = useApi<LoginEntry[]>(isAdmin ? null : "/auth/users");
  const people = allUsers.data ?? loginUsers.data ?? [];
  const article = useApi<Article>(articleId ? `/articles/${articleId}` : null);

  const query = useMemo(() => {
    const p = new URLSearchParams({ limit: String(LIMIT + 1) });
    if (articleId) p.set("articleId", articleId);
    if (type) p.set("type", type);
    if (userId) p.set("userId", userId);
    const days = DAYS[period];
    if (days != null) {
      const from = new Date();
      from.setHours(0, 0, 0, 0);
      from.setDate(from.getDate() - days);
      p.set("from", from.toISOString());
    }
    return `/movements?${p}`;
  }, [articleId, type, userId, period]);
  const movements = useApi<Movement[]>(query, { live: true });

  const operations = useMemo(() => groupMovements(movements.data ?? [], LIMIT), [movements.data]);
  const rows = useMemo(() => {
    const words = searchable(q).split(/\s+/).filter(Boolean);
    return operations.filter((o) => {
      const text = searchable(`${o.articleDesignation} ${o.articleProductRef ?? ""} ${o.articleReference} ${serialsOf(o)}`);
      return words.every((w) => text.includes(w));
    });
  }, [operations, q]);
  const { visible, more } = useMore(rows, `${query}|${q}`);
  const open = operations.find((o) => o.key === openKey);
  const detail = [article.data?.designation, period !== "tout" && PERIOD_WORDS[period], type && MOVEMENT_WORDS[type as MovementType], people.find((u) => String(u.id) === userId)?.displayName, q.trim() && `recherche « ${q.trim()} »`]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="page">
      <PageHead title="Historique" text="Tout ce qui est entré et sorti du stock.">
        <ExportButtons title="Historique du stock" detail={detail} file="historique" columns={COLUMNS} rows={rows} />
      </PageHead>
      <div className="filters">
        {articleId ? (
          <span className="chip grow" style={{ minHeight: 52 }}>
            <span className="grow">{article.data ? `${article.data.designation} (${refs(article.data.productRef, article.data.reference)})` : "Un seul article"}</span>
            <button type="button" aria-label="Voir tous les articles" onClick={() => router.replace("/history")}><X size={20} aria-hidden /></button>
          </span>
        ) : (
          <SearchBox label="Chercher un article" value={q} onChange={setQ} />
        )}
        <select aria-label="Quoi" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Entrées, sorties et autres</option>
          {(Object.keys(MOVEMENT_WORDS) as MovementType[]).map((t) => <option key={t} value={t}>{MOVEMENT_WORDS[t]}</option>)}
        </select>
        {people.length > 1 && (
          <select aria-label="Personne" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Toutes les personnes</option>
            {people.map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}
          </select>
        )}
      </div>
      <Tabs value={period} onChange={setPeriod} items={(Object.keys(PERIOD_WORDS) as Period[]).map((key) => ({ key, label: PERIOD_WORDS[key] }))} />
      {movements.error || !movements.data ? (
        <Waiting of={movements} />
      ) : (
        <>
          {movements.data.length > LIMIT && (
            <Message kind="warning">Il y a trop de lignes : seules les plus récentes sont affichées. Choisissez une période ou un article pour voir le reste.</Message>
          )}
          <div className="card table-card">
            <table className="table" style={{ minWidth: 860 }}>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Quoi</th>
                  <th scope="col" style={{ width: "34%" }}>Article</th>
                  <th scope="col" className="num">Nombre</th>
                  <th scope="col" className="num">Stock après</th>
                  <th scope="col">Par</th>
                  <th scope="col"><span className="sr-only">Ouvrir</span></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((o) => {
                  const undone = o.movements.filter((m) => m.reversedByMovementId).length;
                  return (
                    <tr key={o.key}>
                      <td className="nowrap">{formatDateTime(o.createdAt)}</td>
                      <td>
                        <b>{MOVEMENT_WORDS[o.type]}</b>
                        {undone > 0 && <div className="small">{undone === o.movements.length ? "Annulé" : `${undone} sur ${o.movements.length} annulés`}</div>}
                      </td>
                      <th scope="row"><div className="name">{o.articleDesignation}</div><div className="ref">{refs(o.articleProductRef, o.articleReference)}</div></th>
                      <td className={`num ${o.delta > 0 ? "t-ok" : "t-out"}`}>{formatSigned(o.delta)}</td>
                      <td className="num num-light">{formatNumber(o.balanceAfter)}</td>
                      <td>{o.actorName}</td>
                      <td className="act"><Button variant="secondary" size="small" onClick={() => setOpenKey(o.key)}>Voir</Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {rows.length === 0 && <p className="empty">{q ? "Aucun article trouvé. Essayez un autre mot." : "Rien pour ce choix."}</p>}
            {more}
          </div>
        </>
      )}
      {open && <OperationDialog operation={open} onClose={() => setOpenKey(null)} onChanged={movements.reload} />}
    </div>
  );
}

function OperationDialog({ operation: o, onClose, onChanged }: { operation: Operation; onClose: () => void; onChanged: () => Promise<void> }) {
  const { can, notify, notifyError } = useSession();
  const [undoing, setUndoing] = useState<Movement | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const undo = async () => {
    if (!undoing) return;
    setBusy(true);
    try {
      await api(`/movements/${undoing.id}/reverse`, { body: { reason, idempotencyKey: newKey() } });
      notify("C'est annulé. Le stock est corrigé.");
      setUndoing(null);
      setReason("");
      await onChanged();
    } catch (e) {
      if (e instanceof ApiError && e.code === "SERIAL_STATE") notify("Cette pièce a encore bougé après : on ne peut plus annuler cette ligne.", true);
      else if (e instanceof ApiError && e.code === "INSUFFICIENT_STOCK") notify("Une partie de ces pièces est déjà sortie : on ne peut plus annuler cette ligne.", true);
      else notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  if (undoing) {
    return (
      <Dialog
        key="undo"
        title="Annuler cette ligne ?"
        onClose={() => setUndoing(null)}
        confirm={{ label: "Oui, annuler la ligne", danger: true, onClick: undo, disabled: busy || !reason.trim() }}
      >
        <p>
          {MOVEMENT_WORDS[o.type]} de « {o.articleDesignation} »{undoing.serialNumber && `, numéro ${undoing.serialNumber}`} : le stock est corrigé de {formatSigned(-undoing.quantityDelta)}.
        </p>
        <Field label="Pourquoi ?"><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} /></Field>
      </Dialog>
    );
  }
  const undoable = can("REVERSE_MOVEMENT") && o.type !== "REVERSAL";
  return (
    <Dialog key="view" title={`${MOVEMENT_WORDS[o.type]} : ${formatSigned(o.delta)}`} onClose={onClose} closeLabel="Fermer">
      <dl className="facts">
        <div><dt>Article</dt><dd>{o.articleDesignation}</dd></div>
        <div><dt>Date</dt><dd>{formatDateTime(o.createdAt)}</dd></div>
        <div><dt>Par</dt><dd>{o.actorName}</dd></div>
        <div><dt>Stock après</dt><dd>{o.balanceAfter}</dd></div>
        {o.reason && <div><dt>Raison</dt><dd>{o.reason}</dd></div>}
        {o.referenceDocument && <div><dt>Document</dt><dd>{o.referenceDocument}</dd></div>}
      </dl>
      <div>
        {o.movements.some((m) => m.serialNumber) && <h3 style={{ marginBottom: 8 }}>{o.movements.length > 1 ? "Les pièces" : "La pièce"}</h3>}
        {o.movements.map((m) => (
          <div key={m.id} className="mini" style={{ minHeight: 60 }}>
            <span>{m.serialNumber ?? plural(m.quantity, "pièce", "pièces")}</span>
            {m.reversedByMovementId ? (
              <Tag tone="grey">Annulé</Tag>
            ) : undoable ? (
              <Button variant="secondary" size="small" icon={<Undo2 size={18} aria-hidden />} onClick={() => setUndoing(m)}>Annuler</Button>
            ) : null}
          </div>
        ))}
      </div>
    </Dialog>
  );
}

export default function HistoryPage() {
  return <Suspense><HistoryContent /></Suspense>;
}
