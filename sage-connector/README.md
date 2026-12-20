# Connecteur Sage (vide, à concevoir)

Module **séparé et non branché** : il ne fait rien pour l'instant.

## Ce qui est certain
- Les données partiront **vers** Sage ERP (export).

## Ce qui n'est pas encore décidé
- La méthode : connexion directe à la base Sage (probable), API Sage, ou fichiers d'échange. À confirmer avec l'équipe technique Sage.
- Les données envoyées (mouvements de stock, articles, résultats d'inventaire…), leur fréquence et le sens retour éventuel (import depuis Sage).

## Pourquoi un module à part
- Le serveur (`api/`) reste indépendant de Sage : il peut tourner, et l'application être utilisée, sans Sage.
- Le registre des mouvements est immuable et chaque ligne a un identifiant stable et un `row_version` croissant :
  le futur connecteur pourra lire « tout ce qui est nouveau depuis le dernier envoi » sans rien modifier côté inventaire
  (même principe que `GET /api/sync/pull`).

Le contrat ci-dessous (`src/index.ts`) n'est qu'un point de départ, à revoir quand la méthode sera choisie.
