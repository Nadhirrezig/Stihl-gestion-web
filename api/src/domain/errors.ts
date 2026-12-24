/**
 * Erreurs métier, avec les mêmes messages (en français) que l'application Android.
 * [code] est stable : la tablette peut s'en servir pour réagir à une erreur précise.
 */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number = 422,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const Errors = {
  validation: (message: string) => new DomainError("VALIDATION", message, 422),
  notFound: (what: string) => new DomainError("NOT_FOUND", `${what} introuvable.`, 404),
  invalidState: (message: string) => new DomainError("INVALID_STATE", message, 409),
  noActiveUser: () => new DomainError("NO_ACTIVE_USER", "Aucun utilisateur connecté : connectez-vous.", 401),
  permissionDenied: (action: string) =>
    new DomainError("PERMISSION_DENIED", `Action non autorisée pour votre rôle : ${action}.`, 403),
  insufficientStock: (available: number, requested: number) =>
    new DomainError("INSUFFICIENT_STOCK", `Stock insuffisant : ${available} disponible(s), ${requested} demandé(s).`, 409, {
      available,
      requested,
    }),
  inventoryInProgress: () =>
    new DomainError(
      "INVENTORY_IN_PROGRESS",
      "Un inventaire est en cours : les entrées et sorties sont bloquées jusqu'à sa validation ou son annulation.",
      409,
    ),
  duplicateSerial: (message: string) => new DomainError("DUPLICATE_SERIAL", message, 409),
  serialState: (message: string) => new DomainError("SERIAL_STATE", message, 409),
  alreadyReversed: () => new DomainError("ALREADY_REVERSED", "Ce mouvement a déjà été contrepassé.", 409),
  integrity: (message: string) => new DomainError("INTEGRITY", message, 409),
};
