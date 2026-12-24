/** Types des réponses de l'API (voir api/src/services/mappers.ts). */
export type Permission =
  | "MANAGE_ARTICLES" | "ARCHIVE_ARTICLES" | "MANAGE_CATEGORIES" | "STOCK_MOVEMENT" | "REVERSE_MOVEMENT"
  | "INVENTORY_START" | "INVENTORY_COUNT" | "INVENTORY_POST" | "INVENTORY_CANCEL" | "MANAGE_USERS";

export const INVENTORY_PERMISSIONS: Permission[] = ["INVENTORY_START", "INVENTORY_COUNT", "INVENTORY_POST", "INVENTORY_CANCEL"];

export type StockStatus = "NORMAL" | "LOW" | "OUT";
export type MovementType = "OPENING_BALANCE" | "STOCK_IN" | "STOCK_OUT" | "RETURN_IN" | "INVENTORY_GAIN" | "INVENTORY_LOSS" | "REVERSAL";

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  OPENING_BALANCE: "Stock initial",
  STOCK_IN: "Entrée",
  STOCK_OUT: "Sortie",
  RETURN_IN: "Retour en stock",
  INVENTORY_GAIN: "Ajustement inventaire (+)",
  INVENTORY_LOSS: "Ajustement inventaire (−)",
  REVERSAL: "Contrepassation",
};
export const MANUAL_TYPES: MovementType[] = ["STOCK_IN", "STOCK_OUT", "RETURN_IN"];

export type CurrentUser = {
  id: number;
  displayName: string;
  mustChangePin: boolean;
  role: { id: number; name: string; isAdmin: boolean };
  permissions: Permission[];
};

export type LoginEntry = { id: number; displayName: string; roleName: string; hasPin: boolean };

export type Serial = { id: number; articleId: number; value: string; status: "IN_STOCK" | "OUT_OF_STOCK" | "RETIRED"; createdAt: string };

export type Article = {
  id: number;
  reference: string;
  designation: string;
  categoryId: number | null;
  categoryName: string | null;
  initialQuantity: number;
  minimumQuantity: number;
  currentQuantity: number;
  stockStatus: StockStatus;
  imagePath: string | null;
  isActive: boolean;
  barcode: string | null;
  barcodeId: number | null;
  createdAt: string;
  updatedAt: string;
  lastStockMovementAt: string | null;
  serials?: Serial[];
};

export type Movement = {
  id: number;
  articleId: number;
  articleReference: string;
  articleDesignation: string;
  type: MovementType;
  typeLabel: string;
  quantity: number;
  quantityDelta: number;
  balanceBefore: number;
  balanceAfter: number;
  reason: string | null;
  referenceDocument: string | null;
  serialNumber: string | null;
  reversalOfMovementId: number | null;
  reversedByMovementId: number | null;
  actorUserId: number;
  actorName: string;
  createdAt: string;
};

export type Category = { id: number; name: string; isActive: boolean; articleCount: number };

export type Session = {
  id: number;
  reference: string;
  status: "DRAFT" | "IN_PROGRESS" | "REVIEW" | "POSTED" | "CANCELLED";
  statusLabel: string;
  isActive: boolean;
  startedAt: string;
  finishedAt: string | null;
  postedAt: string | null;
  cancelledAt: string | null;
  startedByName: string;
  postedByName: string | null;
  notes: string | null;
};

export type CountLine = {
  id: number;
  articleId: number;
  reference: string;
  designation: string;
  theoreticalQuantity: number;
  countedQuantity: number;
  isCounted: boolean;
  difference: number;
  countLastScanAt: string | null;
};

export type ScanOutcome = {
  result: string;
  rawValue: string;
  articleId: number | null;
  articleReference: string | null;
  articleDesignation: string | null;
  countedQuantity: number | null;
  message: string;
  isAccepted: boolean;
  selectsArticle: boolean;
};

export type Role = { id: number; name: string; isAdmin: boolean; isOffline: boolean; permissions: Permission[]; userCount?: number };
export type User = {
  id: number;
  displayName: string;
  isActive: boolean;
  hasPin: boolean;
  isOfflineAccount: boolean;
  lockedUntil: string | null;
  role: { id: number; name: string; isAdmin: boolean };
};
export type Metrics = { activeArticles: number; totalQuantity: number; lowStockCount: number; outOfStockCount: number };
