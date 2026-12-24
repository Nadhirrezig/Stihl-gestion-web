"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { ExportButtons, type SheetColumn } from "@/components/Export";
import { Button, Dialog, Field, Message, PageHead, PurchaseTag, useMore, Waiting } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDateTime, formatNumber, plural } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { Purchase, PurchaseLine, Session } from "@/lib/types";

const serialsOf = (l: PurchaseLine) => l.serials.map((s) => s.value).join(", ");

const COLUMNS: SheetColumn<PurchaseLine>[] = [
  { label: "Ref°", value: (l) => l.productRef, width: 20, nowrap: true },
  { label: "Numéro", value: (l) => l.reference, width: 14, nowrap: true },
  { label: "Article", value: (l) => l.designation, width: 42 },
  { label: "Qté", value: (l) => l.quantity, width: 10 },
  { label: "Numéros de série", value: serialsOf, width: 44, excelOnly: true },
];

/** Une facture achat : comparer les lignes comptées avec la facture papier, puis confirmer ou renvoyer. */
export default function PurchasePage() {
  const { id } = useParams<{ id: string }>();
  const { can, notify, notifyError } = useSession();
  const purchase = useApi<Purchase & { lines: PurchaseLine[] }>(`/purchases/${id}`, { live: true });
  const inventory = useApi<{ session: Session | null }>("/inventory/active", { live: true });
  const [asking, setAsking] = useState<"confirm" | "return" | "cancel" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const p = purchase.data;
  const { visible, more } = useMore(p?.lines ?? [], id);

  const act = async (path: string, body: unknown, message: string) => {
    setBusy(true);
    try {
      await api(`/purchases/${id}/${path}`, { body });
      notify(message);
      setNote("");
    } catch (e) {
      notifyError(e);
    } finally {
      // Aussi après un refus : la tablette a pu changer le document entre-temps.
      setAsking(null);
      await Promise.all([purchase.reload(), inventory.reload()]);
      setBusy(false);
    }
  };

  const back = { href: "/purchases", label: "Toutes les factures achat" };
  if (purchase.error || !p) {
    return (
      <div className="page">
        <PageHead title="Facture achat" back={back} />
        <Waiting of={purchase} />
      </div>
    );
  }

  const submitted = p.status === "SUBMITTED";
  const canConfirm = submitted && can("PURCHASE_CONFIRM");
  const canCancel = can("PURCHASE_CREATE") && (p.status === "COUNTING" || canConfirm);
  const open = inventory.data?.session;

  return (
    <div className="page">
      <PageHead title={`Facture achat ${p.number}`} text={<PurchaseTag status={p.status} />} back={back}>
        <ExportButtons title={`Facture achat ${p.number}`} detail={`${plural(p.lineCount, "article", "articles")}, ${plural(p.totalQuantity, "pièce", "pièces")}`} file="facture-achat" columns={COLUMNS} rows={p.lines} />
      </PageHead>
      {p.status === "COUNTING" && (
        <Message kind={p.returnNote ? "warning" : "info"}>
          {p.returnNote
            ? `Renvoyée à corriger le ${formatDateTime(p.returnedAt)} par ${p.returnedByName} : ${p.returnNote}`
            : "Le comptage se fait avec la tablette. Quand il est envoyé, vous pourrez le vérifier ici."}
        </Message>
      )}
      {canConfirm && open && <Message kind="warning">L&apos;inventaire {open.reference} est en cours. Vous pourrez confirmer cette facture quand il sera terminé.</Message>}

      <div className="stats">
        <Step title="Créée" by={p.createdByName} at={p.createdAt} />
        <Step title="Comptée" by={p.submittedByName} at={p.submittedAt} hidden={p.status === "COUNTING"} />
        {p.status === "CANCELLED" ? <Step title="Annulée" by={p.cancelledByName} at={p.cancelledAt} /> : <Step title="Confirmée" by={p.postedByName} at={p.postedAt} />}
      </div>

      <div className="card table-card">
        {p.lines.length === 0 ? (
          <p className="empty">Rien n&apos;est encore scanné.</p>
        ) : (
          <table className="table" style={{ minWidth: 640 }}>
            <thead>
              <tr>
                <th scope="col">Ref°</th>
                <th scope="col" style={{ width: "50%" }}>Article</th>
                <th scope="col" className="num">Qté</th>
                <th scope="col">Scanné par</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((l) => (
                <tr key={l.id}>
                  <td className="nowrap"><b>{l.productRef ?? "–"}</b></td>
                  <th scope="row">
                    <div className="name">{l.designation}</div>
                    <div className="ref">{l.reference}{l.serials.length > 0 && ` · N° de série : ${serialsOf(l)}`}</div>
                  </th>
                  <td className="num">{formatNumber(l.quantity)}</td>
                  <td>{l.updatedByName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {more}
        {p.lines.length > 0 && <div className="more"><b>Total : {plural(p.lineCount, "article", "articles")}, {plural(p.totalQuantity, "pièce", "pièces")}</b></div>}
      </div>

      {(submitted || canCancel) && (
        <div className="card card-pad">
          <div className="page-head">
            <p style={{ flex: "1 1 320px", margin: 0, fontSize: 17, color: "inherit" }}>
              {canConfirm ? "Comparez avec la facture papier. Si vous confirmez, ces quantités entrent en stock."
                : submitted ? "L'administrateur doit vérifier et confirmer cette facture."
                : "Le stock ne change pas tant que la facture n'est pas confirmée."}
            </p>
            <div className="row">
              {canCancel && <Button variant="danger" onClick={() => setAsking("cancel")} disabled={busy}>Annuler la facture</Button>}
              {canConfirm && <Button variant="secondary" onClick={() => setAsking("return")} disabled={busy}>Renvoyer à corriger</Button>}
              {canConfirm && <Button onClick={() => setAsking("confirm")} disabled={busy || !!open}>Confirmer</Button>}
            </div>
          </div>
        </div>
      )}

      {asking === "confirm" && (
        <Dialog
          title="Le comptage est correct ?"
          onClose={() => setAsking(null)}
          confirm={{ label: "Oui, confirmer", disabled: busy, onClick: () => act("confirm", { submittedAt: p.submittedAt }, "Facture achat confirmée. Le stock est à jour.") }}
        >
          <p>{plural(p.totalQuantity, "pièce entre", "pièces entrent")} en stock ({plural(p.lineCount, "article", "articles")}).</p>
        </Dialog>
      )}
      {asking === "return" && (
        <Dialog
          title="Renvoyer à corriger ?"
          onClose={() => setAsking(null)}
          confirm={{ label: "Oui, renvoyer", disabled: busy || !note.trim(), onClick: () => act("return", { note }, "Facture renvoyée sur la tablette.") }}
        >
          <p>L&apos;utilisateur retrouve la facture sur la tablette, avec tout ce qui est déjà scanné.</p>
          <Field label="Que faut-il corriger ?"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} /></Field>
        </Dialog>
      )}
      {asking === "cancel" && (
        <Dialog
          title="Annuler cette facture achat ?"
          onClose={() => setAsking(null)}
          confirm={{ label: "Oui, annuler la facture", danger: true, disabled: busy, onClick: () => act("cancel", {}, "Facture achat annulée. Le stock n'a pas changé.") }}
        >
          <p>Ce qui a été scanné ne servira pas et le stock ne change pas. Vous pourrez réutiliser ce numéro.</p>
        </Dialog>
      )}
    </div>
  );
}

function Step({ title, by, at, hidden }: { title: string; by: string | null; at: string | null; hidden?: boolean }) {
  const done = at && !hidden;
  return (
    <div className="card stat">
      <span>{title}</span>
      <b style={{ display: "block", marginTop: 4, fontSize: 19 }}>{done ? by : "Pas encore"}</b>
      <span className="small">{done ? formatDateTime(at) : "–"}</span>
    </div>
  );
}
