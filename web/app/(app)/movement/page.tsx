"use client";

import { CheckCircle2, History, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { Button, Chip, ConfirmDialog, Loading, MessageBanner, ScanInput, ScreenScaffold, SectionCard, TextField } from "@/components/ui";
import { api, newKey } from "@/lib/api";
import { useApi, useSession } from "@/lib/session";
import { INVENTORY_PERMISSIONS, MANUAL_TYPES, MOVEMENT_LABELS, type Article, type MovementType, type Session } from "@/lib/types";

const normalize = (raw: string) => raw.replace(/[\u0000-\u001f\u007f-\u009f\s]/g, "").toUpperCase();
type Lookup = { status: "FOUND" | "MULTIPLE" | "UNKNOWN"; matches: { article: Article }[] };

/**
 * Entrée / sortie / retour (MovementScreen.kt) : 1. l'article (scan ou recherche),
 * 2. le n° de série de chaque unité, 3. motif et document, puis confirmation.
 */
function MovementContent() {
  const router = useRouter();
  const params = useSearchParams();
  const { can, notify, notifyError } = useSession();
  const [type, setType] = useState<MovementType>((params.get("type") as MovementType) || "STOCK_IN");
  const [articleId, setArticleId] = useState<number | null>(params.get("articleId") ? Number(params.get("articleId")) : null);
  const [search, setSearch] = useState("");
  const [newSerials, setNewSerials] = useState<string[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [document, setDocument] = useState("");
  const [warning, setWarning] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  // Même clé tant que la saisie n'a pas abouti : un double envoi n'enregistre qu'une fois.
  const [key, setKey] = useState(newKey);

  const active = useApi<{ session: Session | null }>("/inventory/active");
  const blocked = !!active.data?.session;
  const article = useApi<Article>(articleId ? `/articles/${articleId}` : null, [articleId]);
  const results = useApi<Article[]>(search.trim().length >= 2 ? `/articles?q=${encodeURIComponent(search.trim())}` : null);

  useEffect(() => {
    setNewSerials([]);
    setSelected([]);
    setWarning(null);
  }, [type, articleId]);

  const a = articleId ? article.data : null;
  const expected = type === "STOCK_OUT" ? "IN_STOCK" : "OUT_OF_STOCK";
  const eligible = useMemo(() => (a?.serials ?? []).filter((s) => s.status === expected), [a, expected]);
  const quantity = type === "STOCK_IN" ? newSerials.length : selected.length;
  const direction = type === "STOCK_OUT" ? -1 : 1;
  const after = (a?.currentQuantity ?? 0) + direction * quantity;
  const reasonRequired = type !== "STOCK_IN";

  const pickArticle = async (code: string) => {
    try {
      const r = await api<Lookup>(`/lookup?code=${encodeURIComponent(code)}`);
      if (r.status === "UNKNOWN") setWarning(`Code inconnu : ${code}.`);
      else if (r.status === "MULTIPLE") setWarning("Ce code correspond à plusieurs articles : recherchez par désignation.");
      else {
        setWarning(null);
        setArticleId(r.matches[0].article.id);
      }
    } catch (e) {
      notifyError(e);
    }
  };

  const scanSerial = (code: string) => {
    const n = normalize(code);
    if (a?.barcode && normalize(a.barcode) === n) {
      setWarning(`« ${code} » est le code-barres de l'article : scannez le n° de série de l'unité.`);
      return;
    }
    if (type === "STOCK_IN") {
      if (newSerials.some((s) => normalize(s) === n)) return setWarning(`N° ${code} déjà scanné : non compté.`);
      const known = a?.serials?.find((s) => normalize(s.value) === n);
      if (known?.status === "IN_STOCK") return setWarning(`Le n° de série ${code} est déjà en stock pour cet article.`);
      setWarning(null);
      setNewSerials((l) => [...l, code]);
    } else {
      const serial = eligible.find((s) => normalize(s.value) === n);
      if (!serial) return setWarning(`N° ${code} : aucune unité ${type === "STOCK_OUT" ? "en stock" : "sortie"} avec ce n° pour cet article.`);
      if (selected.includes(serial.value)) return setWarning(`N° ${code} déjà scanné : non compté.`);
      setWarning(null);
      setSelected((l) => [...l, serial.value]);
    }
  };

  const submit = async () => {
    if (!a) return;
    setBusy(true);
    try {
      const res = await api<{ balanceAfter: number; warnings: string[] }>("/movements", {
        body: {
          articleId: a.id,
          type,
          serialNumbers: type === "STOCK_IN" ? newSerials : selected,
          reason: reason || null,
          referenceDocument: document || null,
          idempotencyKey: key,
        },
      });
      notify(`${MOVEMENT_LABELS[type]} enregistrée : stock ${res.balanceAfter}.${res.warnings.length ? " " + res.warnings.join(" ") : ""}`);
      setKey(newKey());
      router.replace(`/articles/${a.id}`);
    } catch (e) {
      notifyError(e);
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScreenScaffold
      title="Entrée / Sortie de stock"
      actions={<button className="icon-btn" aria-label="Historique" title="Historique" onClick={() => router.push("/history")}><History size={22} /></button>}
    >
      {blocked && (
        <MessageBanner
          kind="WARNING"
          text={`Inventaire ${active.data!.session!.reference} en cours : les entrées et sorties sont bloquées jusqu'à sa validation ou son annulation.`}
          action={INVENTORY_PERMISSIONS.some(can) ? <Button variant="text" onClick={() => router.push("/inventory")}>Ouvrir</Button> : undefined}
        />
      )}
      <div className="row">
        {MANUAL_TYPES.map((t) => (
          <Chip key={t} selected={type === t} onClick={() => setType(t)} disabled={blocked}>{MOVEMENT_LABELS[t]}</Chip>
        ))}
      </div>

      <SectionCard title="1. Article">
        {!a ? (
          <>
            <ScanInput label="Scanner l'article (code-barres, référence ou n° de série)" onScan={pickArticle} disabled={blocked} />
            <TextField label="…ou rechercher par désignation / référence" value={search} onChange={setSearch} disabled={blocked} />
            <div className="list">
              {results.data?.slice(0, 8).map((r) => (
                <button key={r.id} className="list-item" onClick={() => { setArticleId(r.id); setSearch(""); }}>
                  <span className="grow"><div className="list-title">{r.designation}</div><div className="list-sub">{r.reference}</div></span>
                  <span className="qty">{r.currentQuantity}</span>
                </button>
              ))}
            </div>
            {articleId && article.loading && <Loading />}
          </>
        ) : (
          <div className="row">
            <span className="grow">
              <div className="list-title">{a.designation}</div>
              <div className="list-sub">{a.reference} · stock {a.currentQuantity}</div>
            </span>
            <Button variant="text" onClick={() => setArticleId(null)}>Changer d&apos;article</Button>
          </div>
        )}
        {warning && <MessageBanner kind="WARNING" text={warning} />}
      </SectionCard>

      {a && (
        <>
          <SectionCard title="2. Numéros de série">
            <ScanInput label="Scanner le n° de série de chaque unité" onScan={scanSerial} disabled={blocked} />
            <span className="muted">Une unité = un n° de série. Un n° déjà scanné n&apos;est pas compté deux fois.</span>
            {type === "STOCK_IN" ? (
              <>
                <b>Nouvelles unités : {newSerials.length}</b>
                <div className="row">
                  {newSerials.map((s) => (
                    <span key={s} className="chip chip-on row" style={{ gap: 6 }}>
                      <span className="mono">{s}</span>
                      <button className="icon-btn" style={{ width: 24, height: 24 }} aria-label={`Retirer ${s}`} onClick={() => setNewSerials((l) => l.filter((x) => x !== s))}><X size={16} /></button>
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <>
                <b>Sélection : {selected.length} / {eligible.length} unité(s) {expected === "IN_STOCK" ? "en stock" : "sorti(s)"}</b>
                {eligible.length === 0 && <span className="muted">Aucune unité disponible pour cette opération.</span>}
                <div className="list">
                  {eligible.map((s) => (
                    <label key={s.id} className="list-item">
                      <input
                        type="checkbox"
                        checked={selected.includes(s.value)}
                        disabled={blocked}
                        onChange={() => setSelected((l) => (l.includes(s.value) ? l.filter((x) => x !== s.value) : [...l, s.value]))}
                        style={{ width: 22, height: 22, accentColor: "var(--orange)" }}
                      />
                      <span className="mono">{s.value}</span>
                    </label>
                  ))}
                </div>
              </>
            )}
          </SectionCard>
          <SectionCard title="3. Détails">
            <TextField label={reasonRequired ? "Motif (obligatoire)" : "Motif (facultatif)"} value={reason} onChange={setReason} disabled={blocked} multiline />
            <TextField label="N° de bon / document (facultatif)" value={document} onChange={setDocument} disabled={blocked} />
            <b style={{ fontSize: 18 }}>Stock actuel : {a.currentQuantity}  →  après l&apos;opération : {after}</b>
            {after < 0 && <MessageBanner kind="ERROR" text="Stock insuffisant : la sortie sera refusée." />}
            <Button icon={<CheckCircle2 size={20} />} onClick={() => setConfirm(true)} disabled={blocked || busy || quantity === 0 || (reasonRequired && !reason.trim())} className="btn-block">
              Valider : {MOVEMENT_LABELS[type].toLowerCase()} de {quantity}
            </Button>
          </SectionCard>
        </>
      )}
      <ConfirmDialog open={confirm && !!a} title={`Confirmer : ${MOVEMENT_LABELS[type]}`} confirmLabel="Valider" onConfirm={submit} onCancel={() => setConfirm(false)} busy={busy}>
        {a && (
          <>
            <div><b>{a.designation}</b> ({a.reference})</div>
            <div>Quantité : {quantity} · stock {a.currentQuantity} → {after}</div>
            <div className="mono">{(type === "STOCK_IN" ? newSerials : selected).join(", ")}</div>
            {reason && <div>Motif : {reason}</div>}
          </>
        )}
      </ConfirmDialog>
    </ScreenScaffold>
  );
}

export default function MovementPage() {
  return (
    <Suspense fallback={<Loading />}>
      <MovementContent />
    </Suspense>
  );
}
