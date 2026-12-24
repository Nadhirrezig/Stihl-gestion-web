# Synchronisation de l'application Android

**En ligne d'abord.** La tablette appelle les mêmes routes que le site web, mais **toujours par le canal
chiffré** ci-dessous (jamais en clair). Le mode hors ligne ne sert qu'en secours, quand le réseau est coupé.

## 0. Canal chiffré : `POST /api/tablet` (clé de synchronisation « sync-key »)

- La clé : 256 bits aléatoires, générés par un administrateur dans le site web (**Paramètres > Clé de
  synchronisation**), affichés **une seule fois** en texte `SK1-XXXX-…` (base32, 13 groupes de 4) et en QR code.
- **Une nouvelle clé révoque l'ancienne immédiatement** : chaque tablette doit recevoir la nouvelle.
- Sur la tablette : **Paramètres > Serveur** (adresse IP, port, sync-key). Les écritures hors ligne restent
  en attente tant que la clé n'est pas la bonne.

Chaque appel de la tablette est emballé :

```jsonc
// Requête : POST /api/tablet
{ "v": 1, "kid": "<16 hex : SHA-256(clé)[0..8]>", "iv": "<12 octets, base64>", "data": "<AES-256-GCM(json) + tag 16 octets, base64>" }
// json chiffré (AAD = "stihl-sync/v1/request/<kid>")
{ "id": "<uuid unique>", "ts": <ms epoch>, "deviceId": "…", "method": "GET|POST|PATCH|PUT|DELETE",
  "path": "/api/articles?q=…", "token": "<jeton ou null>", "body": { … } }

// Réponse 200 : { "v": 1, "iv": "…", "data": "…" } ; json chiffré (AAD = "stihl-sync/v1/response/<id>")
{ "status": 201, "body": { … } }   // statut et corps de la route appelée
```

Refus en clair (rien n'est exécuté) : `401 SYNC_KEY_INVALID` (mauvaise clé ou clé remplacée),
`403 SYNC_KEY_NOT_CONFIGURED`, `401 CLOCK_SKEW` (heure de la tablette à plus de 5 min), `409 REPLAY`
(même `id` déjà reçu). Le jeton obtenu par ce canal est refusé en clair (`TABLET_CHANNEL_REQUIRED`), et
`/api/sync/*` ainsi que la connexion `purpose: "offline-sync"` n'existent que par ce canal.
Vecteur de test commun serveur / Android : `api/test/syncCrypto.test.ts`.

## Connexion

| Appel | Usage |
|---|---|
| `GET /api/auth/users` | Liste des comptes actifs (écran « touchez votre nom ») |
| `POST /api/auth/login` `{userId, pin, deviceId}` | Jeton (12 h par défaut) + profil et droits effectifs |
| `GET /api/auth/me` | Profil à jour (un compte désactivé est refusé) |

## 1. Récupérer les données : `GET /api/sync/pull?since=<curseur>&limit=2000`

- Premier appel : `since=0`. Rappeler avec le `cursor` reçu tant que `hasMore` est vrai, puis garder le dernier curseur.
- `changes` contient, par table, les lignes créées ou modifiées (avec leur `row_version`), et `deleted_rows`
  (codes-barres retirés, rôles supprimés) à effacer localement.
- Les empreintes PIN des utilisateurs ne sont **jamais** envoyées (un PIN de 4 à 6 chiffres se devine à partir de son empreinte).
  Seule exception : `offlineAccount` (voir ci-dessous).
- Toutes les tables sont lues dans un même instantané de la base : aucune ligne ne peut être sautée par le curseur.

## Compte hors ligne partagé

Décision de nadhir : **un seul compte** sert hors ligne, le même pour toutes les tablettes, avec un seul code PIN
(réglé par l'administrateur dans Utilisateurs, sur le site web).

- Utilisable **uniquement sans connexion**. En ligne, chacun se connecte avec son propre compte ;
  `POST /api/auth/login` refuse ce compte (`OFFLINE_ONLY`).
- Droits fixes (rôle verrouillé « Hors ligne ») : compter dans un inventaire déjà ouvert, sorties / retours,
  créer des articles (sans stock de départ). Tout le reste demande une connexion et un compte normal.
- `pull` renvoie `offlineAccount` : `{ id, displayName, enabled, pinHash, pinSalt, permissions }`. `enabled` est faux
  (et l'empreinte nulle) si le compte est désactivé ou sans PIN : la tablette n'autorise alors pas le mode hors ligne.
- Au retour du réseau, la tablette obtient un jeton limité à la synchronisation :
  `POST /api/auth/login { userId: <offlineAccount.id>, pin, purpose: "offline-sync", deviceId }` → jeton valable 15 min,
  accepté **seulement** par `POST /api/sync/push` et `GET /api/sync/pull`. Les écritures sont enregistrées au nom de
  « Compte hors ligne » avec le nom de la tablette (`deviceId`).

La « Ref° » d'un article (vraie référence du produit, ex. `0000-007-3600`) est `product_ref` dans `pull` et `productRef` ailleurs.
Elle est facultative : une tablette qui ne l'envoie pas dans `PATCH /api/articles/:id` ne l'efface pas.

## 2. Écrire hors ligne puis envoyer : `POST /api/sync/push`

Hors ligne, la tablette garde ses écritures dans l'ordre, avec des **identifiants temporaires** (`tmp:…`)
pour ce qu'elle crée. Elle n'invente **jamais** de référence `ART-…` : c'est le serveur qui l'attribue.

```json
{
  "deviceId": "tablette-atelier-1",
  "operations": [
    { "opId": "<uuid>", "type": "article.create", "tempId": "tmp:42",
      "data": { "designation": "Filtre", "productRef": null, "categoryId": 3, "minimumQuantity": 1, "barcode": null,
                "trackSerials": true, "serialNumbers": ["SN1", "SN2"], "clientCreatedAt": "2026-12-20T10:00:00Z" } },
    { "opId": "<uuid>", "type": "movement.record",
      "data": { "articleId": "tmp:42", "movementType": "STOCK_OUT", "serialNumbers": ["SN1"],
                "reason": "Atelier", "referenceDocument": null, "idempotencyKey": "<uuid>",
                "clientCreatedAt": "2026-12-20T10:05:00Z" } },
    { "opId": "<uuid>", "type": "inventory.scan",
      "data": { "sessionId": 7, "code": "SN2", "currentArticleId": "tmp:42", "eventUuid": "<uuid>" } }
  ]
}
```

Réponse : un résultat par opération, dans l'ordre.

```json
{
  "results": [
    { "opId": "…", "type": "article.create", "status": "APPLIED", "mapping": { "tempId": "tmp:42", "id": 118, "reference": "ART-000118" } },
    { "opId": "…", "type": "movement.record", "status": "APPLIED", "result": { "movementIds": [901], "balanceAfter": 1 } },
    { "opId": "…", "type": "inventory.scan", "status": "REJECTED", "error": { "code": "INVALID_STATE", "message": "Cet inventaire est validé : il n'est plus modifiable." } }
  ],
  "idMap": { "tmp:42": 118 }
}
```

- `APPLIED` : enregistré. `DUPLICATE` : déjà reçu (renvoi après coupure), rien de plus n'est créé.
  `REJECTED` : refusé par une règle métier (ex. n° déjà sorti par un collègue entre-temps) ; à montrer à l'utilisateur.
- Chaque opération est enregistrée seule : un refus n'annule pas les précédentes. Une opération qui dépend d'un
  `tmp:` refusé est refusée avec `DEPENDENCY_FAILED`.
- Après l'envoi : remplacer les `tmp:` par les identifiants de `idMap`, puis faire un `pull`.
- Une erreur HTTP 5xx ou réseau : renvoyer **le même lot** plus tard (même `opId`, mêmes clés) ; c'est sans risque.

Stock par quantité ou par n° de série (`track_serials` dans `pull`, `trackSerials` ailleurs) :

- article par quantité (cas normal) : `article.create` et `movement.record` portent `quantity`, sans `serialNumbers` ;
- article suivi par n° de série : `serialNumbers`, un par pièce, sans `quantity` ;
- `inventory.scan` compte +1 sur le code d'un article par quantité. Un nombre saisi à la main hors ligne part en **écart** :
  `{ "type": "inventory.count", "data": { "sessionId": 7, "articleId": 12, "delta": 5, "eventUuid": "<uuid>" } }`.
- `STOCK_IN` et le stock de départ demandent le droit `DIRECT_STOCK_IN`, que le compte hors ligne n'a pas (`PERMISSION_DENIED`).

## Factures achat (en ligne seulement)

Elles ne sont pas dans `pull` : la tablette lit et écrit directement `/api/purchases`.

| Appel | Usage |
|---|---|
| `GET /api/purchases?status=COUNTING` | Factures à compter |
| `GET /api/purchases/:id` | La facture et ses lignes, la dernière scannée en premier |
| `POST /api/purchases/:id/scan` `{code, serialForArticleId?, eventUuid}` | Un scan. `result` : `ADDED`, `SERIAL_NEEDED` (scanner le n° de la pièce, avec `serialForArticleId`), `UNKNOWN_CODE`, `DUPLICATE_SERIAL`, `ARCHIVED_ARTICLE` |
| `POST /api/purchases/:id/lines` `{articleId, code?, eventUuid}` | Article choisi à la main ; `code` devient son code-barres s'il n'en a pas |
| `PATCH` ou `DELETE /api/purchases/:id/lines/:articleId` | Corriger la quantité `{quantity}`, ou retirer la ligne |
| `DELETE /api/purchases/:id/lines/:articleId/serials/:serialId` | Retirer un n° de série |
| `POST /api/purchases/:id/submit` | Envoyer à l'administrateur |

Un scan sans réponse (coupure) se renvoie avec le **même** `eventUuid` : il n'est compté qu'une fois.

## Limites voulues (à valider)

- Un inventaire se **démarre, se termine et se valide en ligne** ; hors ligne on peut seulement compter dans une session déjà ouverte.
- Contrepassation, génération de codes-barres, comptes, rôles et catégories : en ligne uniquement.
