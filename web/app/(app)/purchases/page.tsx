"use client";

import { FilePlus2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { PurchasesToCheck } from "@/components/PurchasesToCheck";
import { ExportButtons, type SheetColumn } from "@/components/Export";
import { Button, Dialog, Field, LinkButton, PageHead, PURCHASE_WORDS, PurchaseTag, SearchBox, Tabs, useMore, Waiting } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDateTime, formatNumber, searchable } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import type { Purchase } from "@/lib/types";

type Filter = "toutes" | Purchase["status"];

const COLUMNS: SheetColumn<Purchase>[] = [
  { label: "N° Facture achat", value: (p) => p.number, width: 22, nowrap: true },
  { label: "Créée le", value: (p) => new Date(p.createdAt), width: 18 },
  { label: "Créée par", value: (p) => p.createdByName, width: 20 },
  { label: "Articles", value: (p) => p.lineCount, width: 10 },
  { label: "Pièces", value: (p) => p.totalQuantity, width: 10 },
  { label: "Comptée par", value: (p) => p.submittedByName, width: 20 },
  { label: "Confirmée le", value: (p) => (p.postedAt ? new Date(p.postedAt) : null), width: 18, excelOnly: true },
  { label: "Confirmée par", value: (p) => p.postedByName, width: 20, excelOnly: true },
  { label: "État", value: (p) => PURCHASE_WORDS[p.status].label, width: 16 },
];

/** Factures achat : créées ici avec leur numéro, comptées sur la tablette, vérifiées et confirmées ici. */
export default function PurchasesPage() {
  const router = useRouter();
  const { can, notify, notifyError } = useSession();
  const purchases = useApi<Purchase[]>("/purchases", { live: true });
  const [chosen, setChosen] = useState<Filter>("toutes");
  const [q, setQ] = useState("");
  const [number, setNumber] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = purchases.data ?? [];

  const found = useMemo(() => {
    const words = searchable(q).split(/\s+/).filter(Boolean);
    return (purchases.data ?? []).filter((p) => words.every((w) => searchable(p.number).includes(w)));
  }, [purchases.data, q]);
  const inFilter = (f: Filter) => (f === "toutes" ? found : found.filter((p) => p.status === f));
  const rows = inFilter(chosen);
  const { visible, more } = useMore(rows, `${chosen}|${q}`);
  const toCheck = list.filter((p) => p.status === "SUBMITTED");

  const create = async () => {
    setBusy(true);
    try {
      await api("/purchases", { body: { number } });
      notify("Facture achat créée. Elle est maintenant sur la tablette, dans « Entrée ».");
      setNumber(null);
      await purchases.reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <PageHead title="Factures achat">
        <ExportButtons title="Factures achat" detail={chosen === "toutes" ? undefined : PURCHASE_WORDS[chosen].label} file="factures-achat" columns={COLUMNS} rows={rows} />
        {can("PURCHASE_CREATE") && <Button icon={<FilePlus2 size={20} aria-hidden />} onClick={() => setNumber("")}>Nouvelle facture achat</Button>}
      </PageHead>
      {purchases.error || !purchases.data ? (
        <Waiting of={purchases} />
      ) : (
        <>
          {toCheck.length > 0 && can("PURCHASE_CONFIRM") && <PurchasesToCheck purchases={toCheck} />}
          {list.length > 0 && (
            <>
              <div className="filters"><SearchBox label="Chercher un N° Facture achat" value={q} onChange={setQ} /></div>
              <Tabs
                value={chosen}
                onChange={setChosen}
                items={[
                  { key: "toutes", label: "Toutes", count: found.length },
                  ...(["COUNTING", "SUBMITTED", "POSTED", "CANCELLED"] as const).map((key) => ({ key, label: PURCHASE_WORDS[key].label, count: inFilter(key).length })),
                ]}
              />
            </>
          )}
          <div className="card table-card">
            {rows.length === 0 ? (
              <p className="empty">{list.length === 0 ? "Il n'y a pas encore de facture achat." : "Aucune facture achat trouvée."}</p>
            ) : (
              <table className="table" style={{ minWidth: 900 }}>
                <thead>
                  <tr>
                    <th scope="col">N° Facture achat</th>
                    <th scope="col">Créée le</th>
                    <th scope="col">Créée par</th>
                    <th scope="col" className="num">Articles</th>
                    <th scope="col" className="num">Pièces</th>
                    <th scope="col">État</th>
                    <th scope="col"><span className="sr-only">Ouvrir</span></th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((p) => (
                    <tr key={p.id} className="pick" onClick={() => router.push(`/purchases/${p.id}`)}>
                      <th scope="row" className="name">{p.number}</th>
                      <td className="nowrap">{formatDateTime(p.createdAt)}</td>
                      <td>{p.createdByName}</td>
                      <td className="num num-light">{formatNumber(p.lineCount)}</td>
                      <td className="num">{formatNumber(p.totalQuantity)}</td>
                      <td><PurchaseTag status={p.status} /></td>
                      <td className="act"><LinkButton variant="secondary" size="small" href={`/purchases/${p.id}`} label={`Voir ${p.number}`}>Voir</LinkButton></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {more}
          </div>
          <p className="muted">Les articles se scannent avec la tablette. Le stock change seulement quand la facture est confirmée.</p>
        </>
      )}
      {number != null && (
        <Dialog title="Nouvelle facture achat" closeLabel="Retour" onClose={() => setNumber(null)} confirm={{ label: "Créer", onClick: create, disabled: busy || !number.trim() }}>
          <Field label="N° Facture achat" help="Écrivez seulement le numéro. Les articles seront scannés avec la tablette.">
            <input value={number} onChange={(e) => setNumber(e.target.value)} maxLength={64} autoComplete="off" spellCheck={false} />
          </Field>
        </Dialog>
      )}
    </div>
  );
}
