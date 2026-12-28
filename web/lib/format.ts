import type { Movement, MovementType } from "./types";

const dateTime = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const date = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
const number = new Intl.NumberFormat("fr-FR");

export const formatDateTime = (iso: string | null | undefined) => (iso ? dateTime.format(new Date(iso)) : "–");
export const formatDate = (iso: string | null | undefined) => (iso ? date.format(new Date(iso)) : "–");
export const formatNumber = (n: number) => number.format(n);
export const formatSigned = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
export const plural = (n: number, one: string, many: string) => `${formatNumber(n)} ${n > 1 ? many : one}`;

/** Date du jour dans un nom de fichier : 2026-12-31. */
export const fileDate = () => {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
};

/** Sous le nom d'un article : sa Ref° (si elle existe), puis son numéro ART-000001. */
export const refs = (productRef: string | null | undefined, reference: string) => (productRef ? `${productRef} · ${reference}` : reference);

/** Recherche sans tenir compte des accents ni des majuscules. */
export const searchable = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Mots simples du site web pour les types de mouvement du serveur. */
export const MOVEMENT_WORDS: Record<MovementType, string> = {
  OPENING_BALANCE: "Stock de départ",
  STOCK_IN: "Entrée",
  STOCK_OUT: "Sortie",
  RETURN_IN: "Retour",
  INVENTORY_GAIN: "Inventaire : en plus",
  INVENTORY_LOSS: "Inventaire : en moins",
  REVERSAL: "Annulation",
};

export type Operation = {
  key: string;
  type: MovementType;
  articleId: number;
  articleReference: string;
  articleProductRef: string | null;
  articleDesignation: string;
  delta: number;
  balanceAfter: number;
  createdAt: string;
  actorName: string;
  reason: string | null;
  referenceDocument: string | null;
  movements: Movement[];
};

/**
 * Le serveur écrit un mouvement par pièce (par n° de série). À l'écran, une entrée de 6 pièces est une
 * seule ligne « +6 » : on regroupe ce qui a été enregistré en une fois (même heure exacte, article, type, personne).
 * [limit] : nombre gardé, quand on demande un mouvement de plus au serveur. Si ce mouvement en trop fait partie
 * de la dernière ligne, elle est incomplète : elle est retirée.
 */
export function groupMovements(list: Movement[], limit?: number): Operation[] {
  const keyOf = (m: Movement) => [m.createdAt, m.articleId, m.type, m.actorUserId, m.reason, m.referenceDocument].join("|");
  const groups = new Map<string, Operation>();
  for (const m of list.slice(0, limit)) {
    const key = keyOf(m);
    const group = groups.get(key);
    if (group) {
      group.delta += m.quantityDelta;
      group.movements.push(m);
    } else {
      groups.set(key, {
        key,
        type: m.type,
        articleId: m.articleId,
        articleReference: m.articleReference,
        articleProductRef: m.articleProductRef,
        articleDesignation: m.articleDesignation,
        delta: m.quantityDelta,
        balanceAfter: m.balanceAfter,
        createdAt: m.createdAt,
        actorName: m.actorName,
        reason: m.reason,
        referenceDocument: m.referenceDocument,
        movements: [m],
      });
    }
  }
  const next = limit ? list[limit] : undefined;
  if (next && groups.size > 1) groups.delete(keyOf(next));
  return [...groups.values()];
}
