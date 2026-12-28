# Gestion Inventaire — serveur central (Docker) et interface web

Un seul serveur pour tout le monde : le **site web** (Next.js) et l'**application Android** existante
s'y connectent. Les utilisateurs, rôles, articles, mouvements et inventaires vivent sur le serveur.

```
 Navigateur ──► web (Next.js, :3000) ──┐
                                       ├──► api (Node/Fastify, :4000) ──► db (PostgreSQL 16)
 Tablette Android ─────────────────────┘
                                         sage-connector/ (vide, non branché)
```

| Dossier | Rôle |
|---|---|
| `api/` | API REST : toutes les règles métier et tous les droits. Schéma : `api/src/db/migrations/001_init.sql` |
| `web/` | Interface web pour ordinateur : consulter, gérer, imprimer et exporter (mêmes comptes et mêmes couleurs que l'application Android) |
| `sage-connector/` | Emplacement réservé pour l'export vers Sage ERP (vide, méthode à confirmer) |
| `docs/` | Contrat de synchronisation pour l'application Android |

## Démarrer

```bash
cp .env.example .env        # changez POSTGRES_PASSWORD et JWT_SECRET
docker compose up -d --build
```

- Web : `http://<serveur>:3000`. Premier lancement : compte **Administrateur**, code PIN provisoire **0000**, à changer tout de suite.
- API pour les tablettes : `http://<serveur>:4000/api` (santé : `/api/health`). Tous les échanges des tablettes sont chiffrés avec la **clé de synchronisation** générée dans le site web (Paramètres > Clé de synchronisation) : voir [docs/sync.md](docs/sync.md).
- Les données sont dans le volume Docker `db-data`.

## Importer une liste d'articles

Le script SQL (Ref°, nom, famille) n'est pas dans ce dépôt, car il contient les données de l'entreprise. Une fois le serveur démarré, à côté de `docker-compose.yml` :

```bash
docker compose cp articles.sql db:/tmp/articles.sql
docker compose exec db psql -U stihl -d stihl -f /tmp/articles.sql   # POSTGRES_USER et POSTGRES_DB de .env
```

Il ajoute seulement les articles dont la Ref° n'existe pas encore : rien n'est modifié ni supprimé, et on peut le relancer sans doublon.

## Site web et tablette : qui fait quoi

| | Site web (ordinateur) | Tablette |
|---|---|---|
| Voir les articles, l'historique, les inventaires | oui, en tableaux avec recherche et filtres | oui |
| Créer et modifier un article, imprimer les étiquettes | oui | oui |
| Entrées, sorties, scanner, compter | non | oui |
| Commencer, vérifier et valider un inventaire | oui | oui |
| Créer une facture achat, la confirmer ou la renvoyer | oui | non |
| Compter une facture achat (scanner les articles) | non | oui |
| Imprimer une liste (A4) ou l'exporter (Excel) | oui | non |
| Utilisateurs, rôles, clé des tablettes | oui (administrateur) | comptes et rôles seulement |

- Le site est écrit avec des mots simples : « Bientôt fini », « Plus de stock », « Il manque 2 », « Annuler ».
- **Imprimer** et **Exporter (Excel)** donnent exactement les lignes affichées, avec la recherche et le filtre choisis.
- **Codes-barres (CSV)**, page Articles : fichier à importer à la main dans le logiciel de gestion (format « MAJ ARTICLES CODE BARRE »).
  Une ligne par article actif qui a un code-barres, sans titres, UTF-8 : `Ref°;nom;catégorie;code-barres`.
  La recherche et le filtre ne comptent pas ; un article sans Ref° ou sans catégorie est laissé de côté et signalé.
- Les fichiers Excel et les feuilles A4 sont faits par le navigateur : rien à installer sur le serveur.

## Facture achat : entrée en stock avec un document

1. **Site web** : un administrateur ou un responsable crée la facture avec son seul numéro (« N° Facture achat », utilisable une fois).
2. **Tablette** : l'utilisateur l'ouvre et scanne. Premier scan = nouvelle ligne, même code encore = +1. La quantité se corrige à la main.
   Code inconnu : il choisit l'article, et le code devient le code-barres de cet article.
3. **Tablette** : il envoie la facture. Elle n'est plus modifiable.
4. **Site web** : l'administrateur confirme (le stock est mis à jour) ou renvoie la facture avec ce qu'il faut corriger.

- Le droit de confirmer est réservé à l'administrateur, qui peut le donner à un autre rôle.
- Pendant un inventaire, on peut compter une facture mais pas la confirmer. Le comptage demande la connexion au serveur.
- Une **entrée sans facture achat** (stock de départ d'un nouvel article compris) demande le droit « Entrées en stock sans facture achat » : administrateur et responsable.

Un article se compte **par quantité**. Pour une machine, cochez « N° de série » sur l'article (possible quand son stock est à 0) : chaque pièce a alors son numéro, à l'entrée, à la sortie, au retour et en inventaire.

## Règles reprises de l'application Android (schéma v3)

- Connexion : toucher son nom, code PIN de 4 à 6 chiffres ; 5 codes faux → compte bloqué 30 s. Empreinte PBKDF2 **identique** à la tablette (testé).
- Rôles : Administrateur (tout, non modifiable), Responsable, Opérateur, + rôles personnalisés, un interrupteur par droit (12 droits). L'interface masque, **le serveur refuse**.
- Registre des mouvements **immuable** (correction = contrepassation), stock **jamais négatif**, articles **jamais supprimés** (archivage).
  Ces règles sont aussi appliquées par PostgreSQL (contraintes et déclencheurs).
- Stock par quantité, ou à l'unité par n° de série si l'article est réglé ainsi ; un seul code-barres par article (créé par le serveur ou scanné, remplaçable) ; étiquettes sur planche A4 de 65 (5 × 13, 38 × 21,2 mm) ou rouleau de 58 mm ; références `ART-000001` / `INV-00001` attribuées **par le serveur**.
- **Ref°** (`articles.product_ref`) : vraie référence du produit (ex. `0000-007-3600`), facultative, modifiable et unique. Elle ne remplace pas le numéro `ART-000001`.
- Clés d'idempotence (UUID) sur mouvements, contrepassations et scans : un renvoi ne crée jamais de doublon.
- **Un seul inventaire ouvert** à la fois ; il bloque entrées et sorties pour tous les utilisateurs.

## Plusieurs utilisateurs en même temps

Les écritures sont courtes et exécutées l'une après l'autre (verrou PostgreSQL) : deux personnes ne peuvent pas
sortir la même unité, ni ouvrir un inventaire pendant qu'un mouvement s'enregistre.

## Application Android : en ligne d'abord

L'application appelle directement l'API. Le mode hors ligne n'est qu'un secours : voir [docs/sync.md](docs/sync.md)
(identifiants temporaires, `POST /api/sync/push`, `GET /api/sync/pull`).

## Développement

```bash
# PostgreSQL local, puis :
cd api && npm install && DATABASE_URL=postgres://… npm run dev     # :4000
cd web && npm install && API_URL=http://localhost:4000 npm run dev # :3000
cd api && DATABASE_URL=postgres://…/base_jetable npm test         # vide la base !
```
