"use client";

import { ArrowDownToLine, ArrowUpFromLine, Eye, PackagePlus, SearchX } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, EmptyState, MessageBanner, ScanInput, ScreenScaffold, SectionCard, StockStatusBadge } from "@/components/ui";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Article, Serial } from "@/lib/types";

type Lookup = { status: "FOUND" | "MULTIPLE" | "UNKNOWN"; rawValue: string; matches: { article: Article; matchedBy: string; serial?: Serial }[] };
const SERIAL_LABELS = { IN_STOCK: "En stock", OUT_OF_STOCK: "Sorti", RETIRED: "Retiré" } as const;

/** Identification d'un code : code-barres, référence ou n° de série, avec actions rapides (ScannerScreen.kt). */
export default function ScannerPage() {
  const router = useRouter();
  const { can, notifyError } = useSession();
  const [result, setResult] = useState<Lookup | null>(null);
  const [busy, setBusy] = useState(false);

  const scan = async (code: string) => {
    setBusy(true);
    try {
      setResult(await api<Lookup>(`/lookup?code=${encodeURIComponent(code)}`));
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenScaffold title="Scanner">
      <SectionCard>
        <ScanInput label="Code-barres, référence ou n° de série" onScan={scan} busy={busy} />
      </SectionCard>
      {result?.status === "UNKNOWN" && (
        <SectionCard>
          <EmptyState icon={<SearchX size={56} />} title="Code inconnu" text={result.rawValue} />
          {can("MANAGE_ARTICLES") && (
            <Button icon={<PackagePlus size={20} />} onClick={() => router.push(`/articles/new?barcode=${encodeURIComponent(result.rawValue)}`)}>
              Créer un article avec ce code
            </Button>
          )}
        </SectionCard>
      )}
      {result && result.status !== "UNKNOWN" && (
        <>
          {result.status === "MULTIPLE" && <MessageBanner kind="WARNING" text="Ce code correspond à plusieurs articles : choisissez le bon." />}
          {result.matches.map((m) => (
            <SectionCard key={`${m.article.id}-${m.matchedBy}-${m.serial?.id ?? ""}`} title={m.article.designation}>
              <div className="row">
                <span className="grow">
                  {m.article.reference} · trouvé par : {m.matchedBy}
                  {!m.article.isActive && " · Archivé"}
                </span>
                <span className="qty">{m.article.currentQuantity}</span>
                <StockStatusBadge status={m.article.stockStatus} />
              </div>
              {m.serial && <MessageBanner text={`N° de série ${m.serial.value} : ${SERIAL_LABELS[m.serial.status]}`} />}
              <div className="grid-kpi">
                <Button variant="secondary" icon={<Eye size={20} />} onClick={() => router.push(`/articles/${m.article.id}`)}>Voir la fiche</Button>
                {can("STOCK_MOVEMENT") && m.article.isActive && (
                  <>
                    <Button icon={<ArrowDownToLine size={20} />} onClick={() => router.push(`/movement?articleId=${m.article.id}&type=STOCK_IN`)}>Entrée</Button>
                    <Button icon={<ArrowUpFromLine size={20} />} onClick={() => router.push(`/movement?articleId=${m.article.id}&type=STOCK_OUT`)}>Sortie</Button>
                  </>
                )}
              </div>
            </SectionCard>
          ))}
        </>
      )}
    </ScreenScaffold>
  );
}
