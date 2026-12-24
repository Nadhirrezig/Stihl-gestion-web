/**
 * Connecteur Sage ERP — VIDE. Aucun import/export n'est implémenté et rien ne l'appelle.
 * Voir ../README.md : la méthode (probablement une connexion directe à la base Sage) reste à confirmer.
 */

/** Curseur du dernier envoi réussi (row_version du registre des mouvements côté serveur). */
export type ExportCursor = { lastRowVersion: number };

export interface SageConnector {
  /** Vérifie que Sage est joignable avec la configuration fournie. */
  checkConnection(): Promise<void>;
  /** Envoie vers Sage les mouvements de stock validés depuis [cursor] ; renvoie le nouveau curseur. */
  exportMovements(cursor: ExportCursor): Promise<ExportCursor>;
}

export class NotImplementedSageConnector implements SageConnector {
  async checkConnection(): Promise<void> {
    throw new Error("Connecteur Sage non implémenté : méthode d'intégration à confirmer.");
  }
  async exportMovements(): Promise<ExportCursor> {
    throw new Error("Connecteur Sage non implémenté : méthode d'intégration à confirmer.");
  }
}
