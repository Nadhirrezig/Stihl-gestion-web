"use client";

import { ArrowLeft, CheckCircle2, AlertTriangle, XCircle, Info, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useSession } from "@/lib/session";
import type { StockStatus } from "@/lib/types";

/**
 * Composants repris de l'application Android (ui/components) : barre de titre anthracite,
 * cartes de section, indicateurs, badges d'état de stock, bandeaux de message, champ de scan.
 */

export function ScreenScaffold(props: {
  title: string;
  subtitle?: string | null;
  back?: boolean | string;
  actions?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const { signOut } = useSession();
  return (
    <div className="screen">
      <header className="topbar">
        {props.back && (
          <button
            className="icon-btn"
            aria-label="Retour"
            onClick={() => (typeof props.back === "string" ? router.push(props.back) : router.back())}
          >
            <ArrowLeft size={24} />
          </button>
        )}
        <div className="topbar-title">
          <div className="title">{props.title}</div>
          {props.subtitle && <div className="subtitle">{props.subtitle}</div>}
        </div>
        <div className="topbar-actions">
          {props.actions}
          <button className="icon-btn" aria-label="Se déconnecter" title="Se déconnecter" onClick={signOut}>
            <LogOut size={22} />
          </button>
        </div>
      </header>
      <main className={props.wide ? "content content-wide" : "content"}>{props.children}</main>
    </div>
  );
}

export function SectionCard(props: { title?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(props.title || props.actions) && (
        <div className="card-head">
          {props.title && <h2>{props.title}</h2>}
          {props.actions && <div className="card-actions">{props.actions}</div>}
        </div>
      )}
      <div className="card-body">{props.children}</div>
    </section>
  );
}

export type MessageKind = "INFO" | "SUCCESS" | "WARNING" | "ERROR";
const kindIcon = { INFO: Info, SUCCESS: CheckCircle2, WARNING: AlertTriangle, ERROR: XCircle };

export function MessageBanner(props: { text: string; kind?: MessageKind; action?: ReactNode }) {
  const kind = props.kind ?? "INFO";
  const Icon = kindIcon[kind];
  return (
    <div className={`banner banner-${kind.toLowerCase()}`} role={kind === "ERROR" ? "alert" : "status"}>
      <Icon size={22} />
      <span className="grow">{props.text}</span>
      {props.action}
    </div>
  );
}

export function KpiCard(props: { label: string; value: string | number; icon: ReactNode; kind?: MessageKind; onClick?: () => void }) {
  const kind = (props.kind ?? "INFO").toLowerCase();
  return (
    <button className={`card kpi ${props.onClick ? "clickable" : ""}`} onClick={props.onClick} disabled={!props.onClick}>
      <span className={`kpi-icon tone-${kind}`}>{props.icon}</span>
      <span className="kpi-value">{props.value}</span>
      <span className="kpi-label">{props.label}</span>
    </button>
  );
}

const stockTone: Record<StockStatus, { label: string; cls: string; Icon: typeof Info }> = {
  NORMAL: { label: "Normal", cls: "badge-normal", Icon: CheckCircle2 },
  LOW: { label: "Stock faible", cls: "badge-low", Icon: AlertTriangle },
  OUT: { label: "Rupture", cls: "badge-out", Icon: XCircle },
};

export function StockStatusBadge({ status }: { status: StockStatus }) {
  const t = stockTone[status];
  return (
    <span className={`badge ${t.cls}`}>
      <t.Icon size={16} /> {t.label}
    </span>
  );
}

export function Button(props: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "text" | "danger";
  icon?: ReactNode;
  disabled?: boolean;
  type?: "button" | "submit";
  className?: string;
}) {
  return (
    <button
      type={props.type ?? "button"}
      className={`btn btn-${props.variant ?? "primary"} ${props.className ?? ""}`}
      onClick={props.onClick}
      disabled={props.disabled}
    >
      {props.icon}
      <span>{props.children}</span>
    </button>
  );
}

export function TextField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  error?: string | null;
  autoFocus?: boolean;
  disabled?: boolean;
  inputMode?: "numeric" | "text";
  multiline?: boolean;
}) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      {props.multiline ? (
        <textarea value={props.value} onChange={(e) => props.onChange(e.target.value)} disabled={props.disabled} rows={3} />
      ) : (
        <input
          value={props.value}
          type={props.type ?? "text"}
          inputMode={props.inputMode}
          placeholder={props.placeholder}
          autoFocus={props.autoFocus}
          disabled={props.disabled}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
      {props.error && <span className="field-error">{props.error}</span>}
    </label>
  );
}

export function Select(props: { label: string; value: string; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.children}
      </select>
    </label>
  );
}

export function Chip(props: { selected: boolean; onClick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" className={`chip ${props.selected ? "chip-on" : ""}`} onClick={props.onClick} disabled={props.disabled}>
      {props.children}
    </button>
  );
}

export function Switch(props: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="switch-row">
      <span className="grow">{props.label}</span>
      <input type="checkbox" role="switch" checked={props.checked} disabled={props.disabled} onChange={(e) => props.onChange(e.target.checked)} />
    </label>
  );
}

/**
 * Champ de scan : les lecteurs de codes-barres (douchette USB, scanner SUNMI) tapent le code puis « Entrée ».
 * Le champ se vide après chaque lecture et reprend le focus, pour enchaîner les scans.
 */
export function ScanInput(props: { label: string; onScan: (code: string) => void; disabled?: boolean; autoFocus?: boolean; busy?: boolean }) {
  const [value, setValue] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if ((props.autoFocus ?? true) && !props.disabled && !props.busy) ref.current?.focus();
  }, [props.disabled, props.busy, props.autoFocus]);
  return (
    <form
      className="scan-field"
      onSubmit={(e) => {
        e.preventDefault();
        const code = value.trim();
        if (!code || props.disabled) return;
        setValue("");
        props.onScan(code);
      }}
    >
      <span className="field-label">{props.label}</span>
      <input
        ref={ref}
        value={value}
        disabled={props.disabled}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Scannez ou tapez le code puis Entrée"
        autoComplete="off"
        spellCheck={false}
      />
    </form>
  );
}

export function ConfirmDialog(props: {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  danger?: boolean;
  busy?: boolean;
}) {
  if (!props.open) return null;
  return (
    <div className="dialog-backdrop" onClick={props.onCancel}>
      <div className="dialog" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <h2>{props.title}</h2>
        <div className="dialog-body">{props.children}</div>
        <div className="dialog-actions">
          <Button variant="text" onClick={props.onCancel}>Annuler</Button>
          <Button variant={props.danger ? "danger" : "primary"} onClick={props.onConfirm} disabled={props.busy}>
            {props.confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function EmptyState(props: { icon: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{props.icon}</div>
      <div className="empty-title">{props.title}</div>
      {props.text && <div className="muted">{props.text}</div>}
      {props.action}
    </div>
  );
}

export function Loading() {
  return <div className="muted pad">Chargement…</div>;
}

export function InfoRow(props: { label: string; value: ReactNode }) {
  return (
    <div className="info-row">
      <span className="muted">{props.label}</span>
      <span className="strong">{props.value}</span>
    </div>
  );
}
