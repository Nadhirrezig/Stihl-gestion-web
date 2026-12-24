/** Énumérations partagées avec l'application Android (mêmes noms de constantes, mêmes libellés). */

export const MovementTypes = {
  OPENING_BALANCE: { label: "Stock initial", direction: 1 },
  STOCK_IN: { label: "Entrée", direction: 1 },
  STOCK_OUT: { label: "Sortie", direction: -1 },
  RETURN_IN: { label: "Retour en stock", direction: 1 },
  INVENTORY_GAIN: { label: "Ajustement inventaire (+)", direction: 1 },
  INVENTORY_LOSS: { label: "Ajustement inventaire (−)", direction: -1 },
  REVERSAL: { label: "Contrepassation", direction: 0 },
} as const;
export type MovementType = keyof typeof MovementTypes;
export const MOVEMENT_TYPES = Object.keys(MovementTypes) as MovementType[];
/** Types saisissables par l'utilisateur depuis l'écran Entrée / Sortie. */
export const MANUAL_TYPES: MovementType[] = ["STOCK_IN", "STOCK_OUT", "RETURN_IN"];

export type SessionStatus = "DRAFT" | "IN_PROGRESS" | "REVIEW" | "POSTED" | "CANCELLED";
export const SessionStatusLabels: Record<SessionStatus, string> = {
  DRAFT: "Brouillon",
  IN_PROGRESS: "Comptage en cours",
  REVIEW: "Revue des écarts",
  POSTED: "Validé",
  CANCELLED: "Annulé",
};
export const ACTIVE_SESSION_STATUSES: SessionStatus[] = ["IN_PROGRESS", "REVIEW"];

/** Document « Facture achat » : compté sur la tablette, vérifié par l'administrateur, puis en stock. */
export type PurchaseStatus = "COUNTING" | "SUBMITTED" | "POSTED" | "CANCELLED";

export type SerialStatus = "IN_STOCK" | "OUT_OF_STOCK" | "RETIRED";
export type StockStatus = "NORMAL" | "LOW" | "OUT";

export type ScanResult =
  | "ACCEPTED"
  | "ARTICLE_SELECTED"
  | "DUPLICATE_SERIAL"
  | "SERIAL_OTHER_ARTICLE"
  | "UNKNOWN_CODE"
  | "AMBIGUOUS_SERIAL"
  | "ARCHIVED_ARTICLE"
  | "UNDO"
  | "MANUAL";

/** Rupture : 0. Faible : 0 < stock ≤ minimum. Normal : stock > minimum (stock officiel uniquement). */
export function stockStatus(current: number, minimum: number): StockStatus {
  if (current <= 0) return "OUT";
  if (current <= minimum) return "LOW";
  return "NORMAL";
}

export const articleReference = (n: number) => `ART-${String(n).padStart(6, "0")}`;
export const sessionReference = (n: number) => `INV-${String(n).padStart(5, "0")}`;
