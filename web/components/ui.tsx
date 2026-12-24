"use client";

import { ArrowLeft, Ban, CheckCircle2, CircleX, Clock, Info, Search, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ApiError } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import type { Purchase, Session, StockStatus } from "@/lib/types";

/** Éléments communs du site web : titres, boutons, étiquettes d'état, tableaux, fenêtres. */

export function PageHead(props: { title: string; text?: ReactNode; back?: { href: string; label: string }; children?: ReactNode }) {
  return (
    <>
      {props.back && (
        <Link href={props.back.href} className="back">
          <ArrowLeft size={20} aria-hidden /> {props.back.label}
        </Link>
      )}
      <div className="page-head">
        <div>
          <h1>{props.title}</h1>
          {props.text && <p>{props.text}</p>}
        </div>
        {props.children && <div className="row">{props.children}</div>}
      </div>
    </>
  );
}

type ButtonLook = { variant?: "primary" | "secondary" | "danger"; size?: "big" | "small"; icon?: ReactNode; children: ReactNode };
const look = (p: ButtonLook) => `btn btn-${p.variant ?? "primary"} ${p.size ? `btn-${p.size}` : ""}`;

export function Button(props: ButtonLook & { onClick?: () => void; disabled?: boolean; type?: "button" | "submit"; label?: string }) {
  return (
    <button type={props.type ?? "button"} className={look(props)} onClick={props.onClick} disabled={props.disabled} aria-label={props.label}>
      {props.icon}
      {props.children}
    </button>
  );
}

export function LinkButton(props: ButtonLook & { href: string; label?: string }) {
  return (
    <Link href={props.href} className={look(props)} aria-label={props.label}>
      {props.icon}
      {props.children}
    </Link>
  );
}

const messageIcons = { error: CircleX, warning: TriangleAlert, success: CheckCircle2, info: Info };

export function Message(props: { kind: keyof typeof messageIcons; children: ReactNode }) {
  const Icon = messageIcons[props.kind];
  return (
    <div className={`msg msg-${props.kind}`} role={props.kind === "error" ? "alert" : "status"}>
      <Icon size={22} aria-hidden />
      <div className="grow">{props.children}</div>
    </div>
  );
}

/** wait : pas encore fait ; grey : annulé, bloqué, caché. */
export type Tone = "ok" | "low" | "out" | "wait" | "grey";
const toneIcons = { ok: CheckCircle2, low: TriangleAlert, out: CircleX, wait: Clock, grey: Ban };

export function Tag({ tone, children }: { tone: Tone; children: ReactNode }) {
  const Icon = toneIcons[tone];
  return (
    <span className={`tag tag-${tone}`}>
      <Icon size={18} aria-hidden /> {children}
    </span>
  );
}

export const STOCK_WORDS: Record<StockStatus, { label: string; tone: Tone }> = {
  NORMAL: { label: "En stock", tone: "ok" },
  LOW: { label: "Bientôt fini", tone: "low" },
  OUT: { label: "Plus de stock", tone: "out" },
};
export const StockTag = ({ status }: { status: StockStatus }) => <Tag tone={STOCK_WORDS[status].tone}>{STOCK_WORDS[status].label}</Tag>;

export const SESSION_WORDS: Record<Session["status"], { label: string; tone: Tone }> = {
  DRAFT: { label: "Pas commencé", tone: "wait" },
  IN_PROGRESS: { label: "En cours", tone: "wait" },
  REVIEW: { label: "À vérifier", tone: "low" },
  POSTED: { label: "Terminé", tone: "ok" },
  CANCELLED: { label: "Annulé", tone: "grey" },
};
export const SessionTag = ({ status }: { status: Session["status"] }) => <Tag tone={SESSION_WORDS[status].tone}>{SESSION_WORDS[status].label}</Tag>;

export const PURCHASE_WORDS: Record<Purchase["status"], { label: string; tone: Tone }> = {
  COUNTING: { label: "À compter", tone: "wait" },
  SUBMITTED: { label: "À vérifier", tone: "low" },
  POSTED: { label: "Confirmée", tone: "ok" },
  CANCELLED: { label: "Annulée", tone: "grey" },
};
export const PurchaseTag = ({ status }: { status: Purchase["status"] }) => <Tag tone={PURCHASE_WORDS[status].tone}>{PURCHASE_WORDS[status].label}</Tag>;

export function SearchBox(props: { label: string; value: string; onChange: (v: string) => void; onEnter?: () => void }) {
  return (
    <div className="search">
      <Search size={22} aria-hidden />
      <input type="search" aria-label={props.label} placeholder={props.label} value={props.value} onChange={(e) => props.onChange(e.target.value)} onKeyDown={(e) => e.key === "Enter" && props.onEnter?.()} autoComplete="off" spellCheck={false} />
    </div>
  );
}

export function Tabs<K extends string>(props: { value: K; onChange: (k: K) => void; items: { key: K; label: string; count?: number }[] }) {
  return (
    <div className="tabs">
      {props.items.map((t) => (
        <button key={t.key} type="button" className="tab" aria-pressed={props.value === t.key} onClick={() => props.onChange(t.key)}>
          {t.label}
          {t.count != null && <span>{formatNumber(t.count)}</span>}
        </button>
      ))}
    </div>
  );
}

export function Field(props: { label: string; help?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="field">
      <span>{props.label}</span>
      {props.children}
      {props.help && <em>{props.help}</em>}
      {props.error && <em className="t-out">{props.error}</em>}
    </label>
  );
}

/** Code PIN tapé au clavier : chiffres seulement, 6 au plus. */
export function PinInput(props: { id?: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; autoComplete?: string }) {
  return (
    <input
      id={props.id}
      className="code"
      type="password"
      inputMode="numeric"
      autoComplete={props.autoComplete ?? "off"}
      autoFocus={props.autoFocus}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
    />
  );
}

export function Dialog(props: {
  title: string;
  onClose: () => void;
  children?: ReactNode;
  confirm?: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean };
  closeLabel?: string;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const box = ref.current;
    if (box && !box.contains(document.activeElement)) (box.querySelector<HTMLElement>("input, select, textarea") ?? box).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key !== "Tab" || !box) return;
      // La touche Tab reste dans la fenêtre.
      const items = [...box.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), input:not(:disabled), select, textarea")];
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, []);

  return (
    <div className="dialog-back" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div ref={ref} className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <form
          className="stack"
          style={{ gap: 20 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (props.confirm && !props.confirm.disabled) props.confirm.onClick();
          }}
        >
          <h2 id={titleId}>{props.title}</h2>
          {props.children}
          <div className="dialog-actions">
            <Button variant="secondary" onClick={props.onClose}>{props.closeLabel ?? "Non, retour"}</Button>
            {props.confirm && (
              <Button type="submit" variant={props.confirm.danger ? "danger" : "primary"} disabled={props.confirm.disabled}>{props.confirm.label}</Button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}

export function CloseButton({ onClick, label = "Fermer" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="btn-icon" aria-label={label} onClick={onClick}>
      <X size={22} aria-hidden />
    </button>
  );
}

/** Attente ou erreur d'une lecture du serveur ; rien quand les données sont là. */
export function Waiting({ of }: { of: { data: unknown; error: ApiError | null; reload: () => Promise<void> } }) {
  if (of.error) {
    return (
      <div className="stack" style={{ alignItems: "flex-start" }}>
        <Message kind="error">{of.error.message}</Message>
        <Button variant="secondary" onClick={() => void of.reload()}>Réessayer</Button>
      </div>
    );
  }
  return of.data == null ? <p className="muted">Chargement…</p> : null;
}

const STEP = 100;

/** Longues listes : 100 lignes, puis un bouton pour voir la suite. */
export function useMore<T>(rows: T[], resetKey: string) {
  const [state, setState] = useState({ key: resetKey, count: STEP });
  const count = state.key === resetKey ? state.count : STEP;
  const left = rows.length - count;
  return {
    visible: rows.slice(0, count),
    more:
      left > 0 ? (
        <div className="more">
          <span className="muted">{formatNumber(count)} lignes sur {formatNumber(rows.length)}</span>
          <Button variant="secondary" size="small" onClick={() => setState({ key: resetKey, count: count + STEP })}>Voir la suite</Button>
        </div>
      ) : null,
  };
}
