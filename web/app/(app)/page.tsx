"use client";

import { AlertTriangle, ArrowLeftRight, ClipboardCheck, List, Package, PackagePlus, ScanLine, Warehouse, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, KpiCard, Loading, MessageBanner, ScreenScaffold, SectionCard, StockStatusBadge } from "@/components/ui";
import { formatDateTime, formatSigned } from "@/lib/format";
import { useApi, useSession } from "@/lib/session";
import { INVENTORY_PERMISSIONS, type Article, type Metrics, type Movement, type Session } from "@/lib/types";

type Dashboard = { metrics: Metrics; activeSession: Session | null; alerts: Article[]; recent: Movement[] };

/** Tableau de bord (DashboardScreen.kt). */
export default function DashboardPage() {
  const router = useRouter();
  const { user, can } = useSession();
  const { data } = useApi<Dashboard>("/dashboard");
  const canMove = can("STOCK_MOVEMENT");
  const canCreate = can("MANAGE_ARTICLES");
  const canInventory = INVENTORY_PERMISSIONS.some(can);

  return (
    <ScreenScaffold title="Tableau de bord" subtitle={user && `Connecté : ${user.displayName} (${user.role.name})`} wide>
      {!data ? (
        <Loading />
      ) : (
        <>
          {data.activeSession && (
            <MessageBanner
              kind="WARNING"
              text={`Inventaire ${data.activeSession.reference} en cours (${data.activeSession.statusLabel}) : entrées et sorties bloquées.`}
              action={canInventory ? <Button variant="text" onClick={() => router.push("/inventory")}>Ouvrir</Button> : undefined}
            />
          )}
          <div className="grid-kpi">
            <KpiCard label="Références actives" value={data.metrics.activeArticles} icon={<Package />} onClick={() => router.push("/articles")} />
            <KpiCard label="Quantité totale en stock" value={data.metrics.totalQuantity} icon={<Warehouse />} />
            <KpiCard label="Stock faible" value={data.metrics.lowStockCount} icon={<AlertTriangle />} kind="WARNING" onClick={() => router.push("/alerts")} />
            <KpiCard label="Ruptures" value={data.metrics.outOfStockCount} icon={<XCircle />} kind="ERROR" onClick={() => router.push("/alerts")} />
          </div>

          <SectionCard title="Actions rapides">
            <div className="grid-kpi">
              <Button icon={<ScanLine size={20} />} onClick={() => router.push("/scanner")}>Scanner</Button>
              {canMove && <Button icon={<ArrowLeftRight size={20} />} onClick={() => router.push("/movement")}>Entrée / Sortie</Button>}
              {canCreate && <Button variant="secondary" icon={<PackagePlus size={20} />} onClick={() => router.push("/articles/new")}>Nouvel article</Button>}
              {canInventory && <Button variant="secondary" icon={<ClipboardCheck size={20} />} onClick={() => router.push("/inventory")}>Inventaire</Button>}
            </div>
          </SectionCard>

          <SectionCard title={`Alertes de stock (${data.alerts.length})`} actions={<Button variant="text" onClick={() => router.push("/alerts")}>Tout voir</Button>}>
            {data.alerts.length === 0 && <span className="muted">Aucune alerte : tous les stocks sont au-dessus du minimum.</span>}
            <div className="list">
              {data.alerts.slice(0, 5).map((a) => (
                <Link key={a.id} href={`/articles/${a.id}`} className="list-item">
                  <span className="grow ellipsis">
                    {a.reference} · {a.designation} — stock {a.currentQuantity} / min {a.minimumQuantity}
                  </span>
                  <StockStatusBadge status={a.stockStatus} />
                </Link>
              ))}
            </div>
          </SectionCard>

          <SectionCard title="Mouvements récents" actions={<Button variant="text" onClick={() => router.push("/history")}>Historique</Button>}>
            {data.recent.length === 0 && <span className="muted">Aucun mouvement enregistré.</span>}
            <div className="list">
              {data.recent.map((m) => (
                <Link key={m.id} href={`/articles/${m.articleId}`} className="list-item">
                  <span className="grow">
                    <div className="ellipsis">{m.typeLabel} · {m.articleDesignation}</div>
                    <div className="list-sub">{formatDateTime(m.createdAt)} · {m.actorName}</div>
                  </span>
                  <span className="qty">{formatSigned(m.quantityDelta)}</span>
                </Link>
              ))}
            </div>
            {data.recent.length === 0 && <Button variant="secondary" icon={<List size={20} />} onClick={() => router.push("/history")}>Voir l&apos;historique complet</Button>}
          </SectionCard>
        </>
      )}
    </ScreenScaffold>
  );
}
