/** Types des réponses de l'API (voir api/src/services/mappers.ts). */
export type Permission =
  | "MANAGE_ARTICLES" | "ARCHIVE_ARTICLES" | "MANAGE_CATEGORIES" | "STOCK_MOVEMENT" | "REVERSE_MOVEMENT"
  | "DIRECT_STOCK_IN" | "PURCHASE_CREATE" | "PURCHASE_CONFIRM"
  | "INVENTORY_START" | "INVENTORY_COUNT" | "INVENTORY_POST" | "INVENTORY_CANCEL" | "MANAGE_USERS";

export const INVENTORY_PERMISSIONS: Permission[] = ["INVENTORY_START", "INVENTORY_COUNT", "INVENTORY_POST", "INVENTORY_CANCEL"];

export type StockStatus = "NORMAL" | "LOW" | "OUT";
export type MovementType = "OPENING_BALANCE" | "STOCK_IN" | "STOCK_OUT" | "RETURN_IN" | "INVENTORY_GAIN" | "INVENTORY_LOSS" | "REVERSAL";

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
  /** Numéro donné par l'application (ART-000001). */
  reference: string;
  /** « Ref° » : vraie référence du produit, facultative. */
  productRef: string | null;
  designation: string;
  categoryId: number | null;
  categoryName: string | null;
  initialQuantity: number;
  minimumQuantity: number;
  currentQuantity: number;
  stockStatus: StockStatus;
  imagePath: string | null;
  isActive: boolean;
  /** Suivi par n° de série (machines) ; sinon l'article se compte par quantité. */
  trackSerials: boolean;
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
  articleProductRef: string | null;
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
  includeUncountedAsZero: boolean;
  /** Totaux, seulement avec ?counts=true. */
  counts?: { articles: number; counted: number; differences: number };
};

/** Facture achat : créée avec son numéro, comptée sur la tablette, confirmée sur le site. */
export type Purchase = {
  id: number;
  number: string;
  status: "COUNTING" | "SUBMITTED" | "POSTED" | "CANCELLED";
  lineCount: number;
  totalQuantity: number;
  createdAt: string;
  createdByName: string;
  submittedAt: string | null;
  submittedByName: string | null;
  returnedAt: string | null;
  returnedByName: string | null;
  returnNote: string | null;
  postedAt: string | null;
  postedByName: string | null;
  cancelledAt: string | null;
  cancelledByName: string | null;
};

export type PurchaseLine = {
  id: number;
  articleId: number;
  reference: string;
  productRef: string | null;
  designation: string;
  trackSerials: boolean;
  quantity: number;
  serials: { id: number; value: string }[];
  updatedByName: string;
};

export type CountLine = {
  id: number;
  articleId: number;
  reference: string;
  productRef: string | null;
  designation: string;
  theoreticalQuantity: number;
  countedQuantity: number;
  isCounted: boolean;
  difference: number;
  countLastScanAt: string | null;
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
