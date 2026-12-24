import { Errors } from "./errors.js";

/** Droits vérifiés par la couche métier (repris de Permissions.kt, mêmes noms et libellés). */
export const PermissionGroups = {
  ARTICLES: "Articles",
  STOCK: "Stock",
  INVENTORY: "Inventaire",
  ADMINISTRATION: "Administration",
} as const;

type PermissionDef = { label: string; switchLabel: string; group: keyof typeof PermissionGroups; configurable: boolean };

export const Permissions = {
  MANAGE_ARTICLES: { label: "créer ou modifier un article", switchLabel: "Créer et modifier les articles (codes-barres compris)", group: "ARTICLES", configurable: true },
  ARCHIVE_ARTICLES: { label: "archiver un article", switchLabel: "Archiver ou réactiver un article", group: "ARTICLES", configurable: true },
  MANAGE_CATEGORIES: { label: "gérer les catégories", switchLabel: "Gérer les catégories", group: "ARTICLES", configurable: true },
  STOCK_MOVEMENT: { label: "enregistrer une sortie ou un retour, ou compter une facture achat", switchLabel: "Sorties, retours et comptage des factures achat", group: "STOCK", configurable: true },
  DIRECT_STOCK_IN: { label: "faire une entrée sans facture achat", switchLabel: "Entrées en stock sans facture achat", group: "STOCK", configurable: true },
  PURCHASE_CREATE: { label: "créer ou annuler une facture achat", switchLabel: "Créer et annuler une facture achat", group: "STOCK", configurable: true },
  PURCHASE_CONFIRM: { label: "confirmer une facture achat", switchLabel: "Confirmer une facture achat (met à jour le stock)", group: "STOCK", configurable: true },
  REVERSE_MOVEMENT: { label: "contrepasser un mouvement", switchLabel: "Contrepasser un mouvement", group: "STOCK", configurable: true },
  INVENTORY_START: { label: "démarrer un inventaire", switchLabel: "Démarrer un inventaire", group: "INVENTORY", configurable: true },
  INVENTORY_COUNT: { label: "compter en inventaire", switchLabel: "Compter pendant un inventaire", group: "INVENTORY", configurable: true },
  INVENTORY_POST: { label: "valider un inventaire", switchLabel: "Valider un inventaire", group: "INVENTORY", configurable: true },
  INVENTORY_CANCEL: { label: "annuler un inventaire", switchLabel: "Annuler un inventaire", group: "INVENTORY", configurable: true },
  // Réservé au rôle Administrateur : aucun autre rôle ne peut se donner les droits d'administration.
  MANAGE_USERS: { label: "gérer les utilisateurs et les rôles", switchLabel: "Gérer les utilisateurs et les rôles", group: "ADMINISTRATION", configurable: false },
} as const satisfies Record<string, PermissionDef>;

export type Permission = keyof typeof Permissions;
export const ALL_PERMISSIONS = Object.keys(Permissions) as Permission[];
export const CONFIGURABLE_PERMISSIONS = ALL_PERMISSIONS.filter((p) => Permissions[p].configurable);
export const INVENTORY_PERMISSIONS: Permission[] = ["INVENTORY_START", "INVENTORY_COUNT", "INVENTORY_POST", "INVENTORY_CANCEL"];

/** Lecture tolérante : un nom inconnu ou non réglable est ignoré (comme Permission.parse). */
export function parsePermissions(names: readonly string[]): Permission[] {
  return CONFIGURABLE_PERMISSIONS.filter((p) => names.includes(p));
}

export type Actor = {
  id: number;
  displayName: string;
  isActive: boolean;
  role: { id: number; name: string; isAdmin: boolean; permissions: Permission[] };
};

/** Le rôle accorde-t-il ce droit ? Le rôle Administrateur accorde tout. */
export function grants(role: Actor["role"], permission: Permission): boolean {
  return role.isAdmin || (Permissions[permission].configurable && role.permissions.includes(permission));
}

/** Droits effectifs (liste complète pour l'administrateur). */
export function effectivePermissions(role: Actor["role"]): Permission[] {
  return ALL_PERMISSIONS.filter((p) => grants(role, p));
}

export function requirePermission(actor: Actor | null | undefined, permission: Permission): Actor {
  if (!actor || !actor.isActive) throw Errors.noActiveUser();
  if (!grants(actor.role, permission)) throw Errors.permissionDenied(Permissions[permission].label);
  return actor;
}

/** Rôles présents dès l'installation (DefaultRoles.kt). */
const OPERATOR: Permission[] = ["MANAGE_ARTICLES", "STOCK_MOVEMENT", "INVENTORY_COUNT"];
const MANAGER: Permission[] = [...OPERATOR, "ARCHIVE_ARTICLES", "MANAGE_CATEGORIES", "DIRECT_STOCK_IN", "PURCHASE_CREATE", "REVERSE_MOVEMENT", "INVENTORY_START", "INVENTORY_POST", "INVENTORY_CANCEL"];
export const DEFAULT_ROLES = [
  { name: "Administrateur", isAdmin: true, permissions: CONFIGURABLE_PERMISSIONS },
  { name: "Responsable", isAdmin: false, permissions: MANAGER },
  { name: "Opérateur", isAdmin: false, permissions: OPERATOR },
];
export const DEFAULT_ADMIN_PIN = "0000";

/**
 * Compte hors ligne partagé par toutes les tablettes (utilisable seulement sans connexion) :
 * usage de base — compter un inventaire déjà ouvert, sorties / retours, créer des articles (sans stock de départ).
 * Son rôle est verrouillé : ni modifiable, ni attribuable à un autre compte.
 */
export const OFFLINE_ROLE = {
  name: "Hors ligne",
  permissions: ["MANAGE_ARTICLES", "STOCK_MOVEMENT", "INVENTORY_COUNT"] as Permission[],
};
export const OFFLINE_ACCOUNT_NAME = "Compte hors ligne";
