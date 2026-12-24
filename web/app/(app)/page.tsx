"use client";

import Link from "next/link";
import { PurchasesToCheck } from "@/components/PurchasesToCheck";
import { LinkButton, PageHead, StockTag, Waiting } from "@/components/ui";
import { formatDateTime, formatNumber, formatSigned, groupMovements, MOVEMENT_WORDS, plural, refs } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import { INVENTORY_PERMISSIONS, type Article, type Metrics, type Movement, type Purchase, type Session } from "@/lib/types";

type Dashboard = { metrics: Metrics; activeSession: Session | null; alerts: Article[]; purchasesToCheck: Purchase[] };
const RECENT = 200;

/** Accueil : ce qui demande une action, puis ce qui vient de bouger. */
export default function HomePage() {
  const { user, can } = useSession();
  const dashboard = useApi<Dashboard>("/dashboard", { live: true });
  const movements = useApi<Movement[]>(`/movements?limit=${RECENT + 1}`, { live: true });
  const d = dashboard.data;
  const session = d?.activeSession;
  const review = session?.status === "REVIEW";
  const recent = groupMovements(movements.data ?? [], RECENT).slice(0, 6);

  return (
    <div className="page">
      <PageHead title={`Bonjour ${user?.displayName}`} />
      {dashboard.error || !d ? (
        <Waiting of={dashboard} />
      ) : (
        <>
          {session && (
            <section className="call">
              <div>
                <h2>{review ? "Le comptage est fini. Il faut le vérifier." : "Un comptage est en cours sur la tablette."}</h2>
                <p>{session.reference}. Les entrées et sorties sont bloquées jusqu&apos;à la fin de l&apos;inventaire.</p>
              </div>
              {INVENTORY_PERMISSIONS.some(can) && (
                <LinkButton size="big" href={`/inventory/${session.id}`}>{review && can("INVENTORY_POST") ? "Vérifier maintenant" : "Voir"}</LinkButton>
              )}
            </section>
          )}
          {can("PURCHASE_CONFIRM") && <PurchasesToCheck purchases={d.purchasesToCheck} />}
          <div className="stats">
            <Link href="/articles" className="card stat"><strong>{formatNumber(d.metrics.activeArticles)}</strong><span>{d.metrics.activeArticles > 1 ? "articles" : "article"} ({plural(d.metrics.totalQuantity, "pièce", "pièces")} en stock)</span></Link>
            <Link href="/articles?etat=bientot-fini" className="card stat"><strong className={d.metrics.lowStockCount ? "t-low" : ""}>{formatNumber(d.metrics.lowStockCount)}</strong><span>bientôt {d.metrics.lowStockCount > 1 ? "finis" : "fini"}</span></Link>
            <Link href="/articles?etat=plus-de-stock" className="card stat"><strong className={d.metrics.outOfStockCount ? "t-out" : ""}>{formatNumber(d.metrics.outOfStockCount)}</strong><span>plus de stock</span></Link>
          </div>

          {d.alerts.length > 0 && (
            <section className="stack">
              <h2>À commander</h2>
              <div className="card table-card">
                <table className="table" style={{ minWidth: 600 }}>
                  <thead>
                    <tr><th scope="col" style={{ width: "50%" }}>Article</th><th scope="col" className="num">Stock</th><th scope="col" className="num">Alerte à partir de</th><th scope="col" style={{ paddingLeft: 48 }}>État</th></tr>
                  </thead>
                  <tbody>
                    {d.alerts.slice(0, 5).map((a) => (
                      <tr key={a.id}>
                        <th scope="row"><Link className="name" href={`/articles?article=${a.id}`}>{a.designation}</Link><div className="ref">{refs(a.productRef, a.reference)}</div></th>
                        <td className="num">{a.currentQuantity}</td>
                        <td className="num num-light">{a.minimumQuantity}</td>
                        <td style={{ paddingLeft: 48 }}><StockTag status={a.stockStatus} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {d.alerts.length > 5 && (
                  <div className="more"><span className="muted">Et {plural(d.alerts.length - 5, "autre article", "autres articles")}.</span>
                    <LinkButton variant="secondary" size="small" href="/articles?etat=plus-de-stock">Voir les articles</LinkButton></div>
                )}
              </div>
            </section>
          )}

          <section className="stack">
            <h2>Derniers mouvements</h2>
            {movements.error || !movements.data ? (
              <Waiting of={movements} />
            ) : (
              <div className="card table-card">
                {recent.length === 0 ? (
                  <p className="empty">Rien n&apos;a encore bougé dans le stock.</p>
                ) : (
                  <table className="table" style={{ minWidth: 640 }}>
                    <thead>
                      <tr><th scope="col">Date</th><th scope="col">Quoi</th><th scope="col" style={{ width: "42%" }}>Article</th><th scope="col" className="num">Nombre</th><th scope="col">Par</th></tr>
                    </thead>
                    <tbody>
                      {recent.map((m) => (
                        <tr key={m.key}>
                          <td className="nowrap">{formatDateTime(m.createdAt)}</td>
                          <td><b>{MOVEMENT_WORDS[m.type]}</b></td>
                          <th scope="row"><Link className="name" href={`/articles?article=${m.articleId}`}>{m.articleDesignation}</Link></th>
                          <td className={`num ${m.delta > 0 ? "t-ok" : "t-out"}`}>{formatSigned(m.delta)}</td>
                          <td>{m.actorName}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {recent.length > 0 && <div className="more"><LinkButton variant="secondary" size="small" href="/history">Voir tout l&apos;historique</LinkButton></div>}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
