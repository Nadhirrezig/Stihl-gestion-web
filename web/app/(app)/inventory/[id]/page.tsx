"use client";

import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import { ExportButtons, type SheetColumn } from "@/components/Export";
import { Button, Dialog, Message, PageHead, SESSION_WORDS, Tabs, Tag, useMore, Waiting, type Tone } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatNumber, refs } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { CountLine, Session } from "@/lib/types";

type Filter = "ecarts" | "pas-comptes" | "tous";
type Row = CountLine & {
  /** Nombre retenu : compté, ou 0 si la validation a mis à zéro les articles pas comptés. */
  final: number | null;
  gap: number;
};

const result = (r: Row) =>
  r.final == null ? "Pas compté" : r.gap < 0 ? `Il manque ${-r.gap}` : r.gap > 0 ? `${r.gap} en trop` : r.isCounted ? "Correct" : "Pas compté";
const resultTone = (r: Row): Tone => (r.final == null ? "wait" : r.gap < 0 ? "out" : r.gap > 0 ? "low" : r.isCounted ? "ok" : "wait");

const COLUMNS: SheetColumn<Row>[] = [
  { label: "Ref°", value: (r) => r.productRef, width: 20, nowrap: true },
  { label: "Numéro", value: (r) => r.reference, width: 14, nowrap: true },
  { label: "Article", value: (r) => r.designation, width: 42 },
  { label: "Dans le système", value: (r) => r.theoreticalQuantity, width: 17 },
  { label: "Compté", value: (r) => (r.isCounted ? r.countedQuantity : null), width: 11 },
  { label: "Différence", value: (r) => (r.final == null ? null : r.gap), width: 12, excelOnly: true },
  { label: "Résultat", value: result, width: 16 },
];

/** Un inventaire : ce que dit le système, ce qui a été compté, puis valider ou annuler. */
export default function InventoryPage() {
  const { id } = useParams<{ id: string }>();
  const { can, notify, notifyError } = useSession();
  const session = useApi<Session>(`/inventory/sessions/${id}`, { live: true });
  const lines = useApi<CountLine[]>(`/inventory/sessions/${id}/lines`, { live: true });
  const [chosen, setChosen] = useState<Filter | null>(null);
  const [asking, setAsking] = useState<"post" | "cancel" | "resume" | null>(null);
  const [toZero, setToZero] = useState(false);
  const [busy, setBusy] = useState(false);

  const s = session.data;
  const setToZeroBefore = s?.status === "POSTED" && s.includeUncountedAsZero;
  const rows = useMemo<Row[]>(
    () =>
      (lines.data ?? []).map((l) => {
        const final = l.isCounted ? l.countedQuantity : setToZeroBefore ? 0 : null;
        return { ...l, final, gap: final == null ? 0 : final - l.theoreticalQuantity };
      }),
    [lines.data, setToZeroBefore],
  );
  const groups = useMemo<Record<Filter, Row[]>>(
    () => ({ ecarts: rows.filter((r) => r.gap !== 0), "pas-comptes": rows.filter((r) => !r.isCounted), tous: rows }),
    [rows],
  );
  const filter: Filter = chosen ?? (groups.ecarts.length ? "ecarts" : "tous");
  const shown = groups[filter];
  const { visible, more } = useMore(shown, filter);
  const good = rows.filter((r) => r.isCounted && r.gap === 0).length;
  const uncounted = groups["pas-comptes"];
  // Sans rien à mettre à zéro, la question ne se pose pas.
  const uncountedInStock = uncounted.filter((r) => r.theoreticalQuantity > 0).length;
  const changes = groups.ecarts.length + (toZero ? uncountedInStock : 0);

  const act = async (path: string, body: unknown, message: string) => {
    setBusy(true);
    try {
      await api(`/inventory/sessions/${id}/${path}`, { body });
      notify(message);
      setAsking(null);
      await Promise.all([session.reload(), lines.reload()]);
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const back = { href: "/inventory", label: "Tous les inventaires" };
  if (session.error || !s || lines.error || !lines.data) {
    return (
      <div className="page">
        <PageHead title="Inventaire" back={back} />
        <Waiting of={session.error || !s ? session : lines} />
      </div>
    );
  }

  const text =
    s.status === "POSTED" ? `Validé le ${formatDate(s.postedAt)} par ${s.postedByName ?? "–"}`
    : s.status === "CANCELLED" ? `Annulé le ${formatDate(s.cancelledAt)}. Le stock n'a pas changé.`
    : s.status === "REVIEW" ? `Compté le ${formatDate(s.finishedAt ?? s.startedAt)}, commencé par ${s.startedByName}`
    : `Commencé le ${formatDate(s.startedAt)} par ${s.startedByName}`;

  return (
    <div className="page">
      <PageHead title={`Inventaire ${s.reference}`} text={<>{text}{s.notes && <><br />Note : {s.notes}</>}</>} back={back}>
        <ExportButtons
          title={`Inventaire ${s.reference}`}
          detail={`${{ ecarts: "Écarts", "pas-comptes": "Articles pas comptés", tous: "Tous les articles" }[filter]} · ${SESSION_WORDS[s.status].label}`}
          file={s.reference.toLowerCase()}
          columns={COLUMNS}
          rows={shown}
        />
      </PageHead>
      {s.status === "IN_PROGRESS" && <Message kind="info">Le comptage continue sur la tablette. Quand il est terminé, vous pourrez le valider ici.</Message>}
      <div className="stats">
        <div className="card stat"><strong className="t-ok">{formatNumber(good)}</strong><span>{good > 1 ? "articles" : "article"} avec le bon nombre</span></div>
        <div className="card stat"><strong className={groups.ecarts.length ? "t-out" : ""}>{formatNumber(groups.ecarts.length)}</strong><span>{groups.ecarts.length > 1 ? "articles" : "article"} avec un écart</span></div>
        <div className="card stat"><strong>{formatNumber(uncounted.length)}</strong><span>{uncounted.length > 1 ? "articles pas comptés" : "article pas compté"}{setToZeroBefore && uncounted.length > 0 && ", mis à 0"}</span></div>
      </div>
      <Tabs
        value={filter}
        onChange={setChosen}
        items={[
          { key: "ecarts", label: "Écarts", count: groups.ecarts.length },
          { key: "pas-comptes", label: "Pas comptés", count: uncounted.length },
          { key: "tous", label: "Tous", count: rows.length },
        ]}
      />
      <div className="card table-card">
        <table className="table" style={{ minWidth: 640 }}>
          <thead>
            <tr>
              <th scope="col" style={{ width: "42%" }}>Article</th>
              <th scope="col" className="num">Dans le système</th>
              <th scope="col" className="num">Compté</th>
              <th scope="col" style={{ paddingLeft: 48 }}>Résultat</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.id}>
                <th scope="row"><div className="name">{r.designation}</div><div className="ref">{refs(r.productRef, r.reference)}</div></th>
                <td className="num num-light">{r.theoreticalQuantity}</td>
                <td className="num">{r.isCounted ? r.countedQuantity : "–"}</td>
                <td style={{ paddingLeft: 48 }}><Tag tone={resultTone(r)}>{result(r)}</Tag></td>
              </tr>
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="empty">{{ ecarts: "Aucun écart.", "pas-comptes": "Tous les articles ont été comptés.", tous: "Aucun article." }[filter]}</p>}
        {more}
      </div>
      {s.isActive && (
        <div className="card card-pad">
          <div className="page-head">
            <p style={{ flex: "1 1 320px", margin: 0, fontSize: 17, color: "inherit" }}>
              {s.status === "REVIEW"
                ? can("INVENTORY_POST") ? "Si vous validez, le stock prend les nombres comptés." : "Un responsable doit valider cet inventaire."
                : "Tant que le comptage n'est pas fini, le stock ne change pas."}
            </p>
            <div className="row">
              {can("INVENTORY_CANCEL") && <Button variant="danger" onClick={() => setAsking("cancel")} disabled={busy}>Annuler l&apos;inventaire</Button>}
              {s.status === "REVIEW" && can("INVENTORY_COUNT") && <Button variant="secondary" onClick={() => setAsking("resume")} disabled={busy}>Recompter</Button>}
              {s.status === "REVIEW" && can("INVENTORY_POST") && <Button onClick={() => { setToZero(false); setAsking("post"); }} disabled={busy}>Valider l&apos;inventaire</Button>}
            </div>
          </div>
        </div>
      )}

      {asking === "post" && (
        <Dialog
          title="Valider l'inventaire ?"
          onClose={() => setAsking(null)}
          confirm={{ label: "Oui, valider", disabled: busy, onClick: () => act("post", { includeUncountedAsZero: toZero }, "Inventaire validé. Le stock est à jour.") }}
        >
          <p>
            {changes === 0 ? "Le stock ne va pas changer." : changes === 1 ? "Le stock de 1 article va changer." : `Le stock de ${formatNumber(changes)} articles va changer.`}{" "}
            Après, on ne peut plus revenir en arrière.
          </p>
          {uncountedInStock > 0 && (
            <fieldset>
              <legend>Pour les articles pas comptés :</legend>
              <label className="radio"><input type="radio" name="uncounted" checked={!toZero} onChange={() => setToZero(false)} />Garder leur stock</label>
              <label className="radio"><input type="radio" name="uncounted" checked={toZero} onChange={() => setToZero(true)} />Mettre leur stock à 0</label>
            </fieldset>
          )}
        </Dialog>
      )}
      {asking === "cancel" && (
        <Dialog
          title="Annuler l'inventaire ?"
          onClose={() => setAsking(null)}
          confirm={{ label: "Oui, annuler l'inventaire", danger: true, disabled: busy, onClick: () => act("cancel", {}, "Inventaire annulé. Le stock n'a pas changé.") }}
        >
          <p>Le stock ne change pas. Ce qui a été compté ne servira pas : il faudra recommencer un inventaire.</p>
        </Dialog>
      )}
      {asking === "resume" && (
        <Dialog
          title="Recompter avec la tablette ?"
          onClose={() => setAsking(null)}
          confirm={{ label: "Oui, recompter", disabled: busy, onClick: () => act("resume", {}, "Le comptage est rouvert sur la tablette.") }}
        >
          <p>Le comptage s&apos;ouvre à nouveau sur la tablette. Ce qui est déjà compté est gardé.</p>
        </Dialog>
      )}
    </div>
  );
}
