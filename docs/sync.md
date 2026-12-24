# Synchronisation de l'application Android

**En ligne d'abord.** La tablette appelle l'API comme le site web (`Authorization: Bearer <jeton>`).
Le mode hors ligne ne sert qu'en secours, quand le réseau est coupé.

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
(réglé par l'administrateur dans Paramètres → Utilisateurs).

- Utilisable **uniquement sans connexion**. En ligne, chacun se connecte avec son propre compte ;
  `POST /api/auth/login` refuse ce compte (`OFFLINE_ONLY`).
- Droits fixes (rôle verrouillé « Hors ligne ») : compter dans un inventaire déjà ouvert, entrées / sorties / retours,
  créer des articles. Tout le reste demande une connexion et un compte normal.
- `pull` renvoie `offlineAccount` : `{ id, displayName, enabled, pinHash, pinSalt, permissions }`. `enabled` est faux
  (et l'empreinte nulle) si le compte est désactivé ou sans PIN : la tablette n'autorise alors pas le mode hors ligne.
- Au retour du réseau, la tablette obtient un jeton limité à la synchronisation :
  `POST /api/auth/login { userId: <offlineAccount.id>, pin, purpose: "offline-sync", deviceId }` → jeton valable 15 min,
  accepté **seulement** par `POST /api/sync/push` et `GET /api/sync/pull`. Les écritures sont enregistrées au nom de
  « Compte hors ligne » avec le nom de la tablette (`deviceId`).

## 2. Écrire hors ligne puis envoyer : `POST /api/sync/push`

Hors ligne, la tablette garde ses écritures dans l'ordre, avec des **identifiants temporaires** (`tmp:…`)
pour ce qu'elle crée. Elle n'invente **jamais** de référence `ART-…` : c'est le serveur qui l'attribue.

```json
{
  "deviceId": "tablette-atelier-1",
  "operations": [
    { "opId": "<uuid>", "type": "article.create", "tempId": "tmp:42",
      "data": { "designation": "Filtre", "categoryId": 3, "minimumQuantity": 1, "barcode": null,
                "serialNumbers": ["SN1", "SN2"], "clientCreatedAt": "2026-12-20T10:00:00Z" } },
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

## Limites voulues (à valider)

- Un inventaire se **démarre, se termine et se valide en ligne** ; hors ligne on peut seulement compter dans une session déjà ouverte.
- Contrepassation, génération de codes-barres, comptes, rôles et catégories : en ligne uniquement.
