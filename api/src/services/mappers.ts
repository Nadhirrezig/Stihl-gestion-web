import { stockStatus, MovementTypes, SessionStatusLabels, type MovementType, type SessionStatus } from "../domain/model.js";

/** Conversion des lignes SQL (snake_case) en objets JSON de l'API (camelCase, dates ISO). */
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export const articleSelect = `
  a.id, a.reference, a.product_ref, a.designation, a.category_id, c.name AS category_name, a.initial_quantity,
  a.minimum_quantity, a.current_quantity, a.image_path, a.is_active, a.track_serials, a.created_at, a.updated_at,
  a.last_stock_movement_at, a.row_version, b.id AS barcode_id, b.raw_value AS barcode
  FROM articles a
  LEFT JOIN categories c ON c.id = a.category_id
  LEFT JOIN barcodes b ON b.article_id = a.id`;

export function toArticle(r: any) {
  return {
    id: r.id,
    reference: r.reference,
    productRef: r.product_ref ?? null,
    designation: r.designation,
    categoryId: r.category_id,
    categoryName: r.category_name ?? null,
    initialQuantity: r.initial_quantity,
    minimumQuantity: r.minimum_quantity,
    currentQuantity: r.current_quantity,
    stockStatus: stockStatus(r.current_quantity, r.minimum_quantity),
    imagePath: r.image_path,
    isActive: r.is_active,
    trackSerials: r.track_serials,
    barcode: r.barcode ?? null,
    barcodeId: r.barcode_id ?? null,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    lastStockMovementAt: iso(r.last_stock_movement_at),
  };
}

export const movementSelect = `
  m.*, a.reference AS article_reference, a.product_ref AS article_product_ref, a.designation AS article_designation,
  u.display_name AS actor_name, s.raw_value AS serial_value
  FROM stock_movements m
  JOIN articles a ON a.id = m.article_id
  JOIN users u ON u.id = m.actor_user_id
  LEFT JOIN serial_numbers s ON s.id = m.serial_number_id`;

export function toMovement(r: any) {
  const type = r.movement_type as MovementType;
  return {
    id: r.id,
    articleId: r.article_id,
    articleReference: r.article_reference,
    articleProductRef: r.article_product_ref ?? null,
    articleDesignation: r.article_designation,
    type,
    typeLabel: MovementTypes[type].label,
    quantity: r.quantity,
    quantityDelta: r.quantity_delta,
    balanceBefore: r.balance_before,
    balanceAfter: r.balance_after,
    reason: r.reason,
    referenceDocument: r.reference_document,
    serialNumberId: r.serial_number_id,
    serialNumber: r.serial_value ?? null,
    inventorySessionId: r.inventory_session_id,
    purchaseDocumentId: r.purchase_document_id,
    reversalOfMovementId: r.reversal_of_movement_id,
    reversedByMovementId: r.reversed_by ?? null,
    idempotencyKey: r.idempotency_key,
    actorUserId: r.actor_user_id,
    actorName: r.actor_name,
    deviceId: r.device_id,
    clientCreatedAt: iso(r.client_created_at),
    createdAt: iso(r.created_at),
  };
}

export const sessionSelect = `
  s.*, su.display_name AS started_by_name, pu.display_name AS posted_by_name
  FROM inventory_sessions s
  JOIN users su ON su.id = s.started_by_user_id
  LEFT JOIN users pu ON pu.id = s.posted_by_user_id`;

export function toSession(r: any) {
  const status = r.status as SessionStatus;
  return {
    id: r.id,
    reference: r.reference,
    status,
    statusLabel: SessionStatusLabels[status],
    isActive: status === "IN_PROGRESS" || status === "REVIEW",
    startedAt: iso(r.started_at),
    finishedAt: iso(r.finished_at),
    postedAt: iso(r.posted_at),
    cancelledAt: iso(r.cancelled_at),
    startedByUserId: r.started_by_user_id,
    startedByName: r.started_by_name,
    postedByUserId: r.posted_by_user_id,
    postedByName: r.posted_by_name ?? null,
    notes: r.notes,
    includeUncountedAsZero: r.include_uncounted_as_zero,
  };
}

export function toSerial(r: any) {
  return { id: r.id, articleId: r.article_id, value: r.raw_value, normalizedValue: r.normalized_value, status: r.status, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) };
}

export { iso };
