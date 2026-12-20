"use client";

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { EmptyState, Loading, ScreenScaffold, SectionCard, StockStatusBadge } from "@/components/ui";
import { useApi } from "@/lib/session";
import type { Article } from "@/lib/types";

/** Alertes : stock faible (≤ minimum) et rupture (0), sur le stock officiel (AlertsScreen.kt). */
export default function AlertsPage() {
  const { data } = useApi<Article[]>("/alerts");
  return (
    <ScreenScaffold title="Alertes de stock" back="/">
      {!data ? (
        <Loading />
      ) : data.length === 0 ? (
        <EmptyState icon={<CheckCircle2 size={56} />} title="Aucune alerte" text="Tous les stocks sont au-dessus du minimum." />
      ) : (
        <SectionCard>
          <div className="list">
            {data.map((a) => (
              <Link key={a.id} href={`/articles/${a.id}`} className="list-item">
                <span className="grow">
                  <div className="list-title ellipsis">{a.designation}</div>
                  <div className="list-sub">{a.reference} · stock {a.currentQuantity} / min {a.minimumQuantity}</div>
                </span>
                <StockStatusBadge status={a.stockStatus} />
              </Link>
            ))}
          </div>
        </SectionCard>
      )}
    </ScreenScaffold>
  );
}
