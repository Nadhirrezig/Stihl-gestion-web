-- Compte hors ligne partagé (décision de nadhir, 2026-12-20) :
--   * un seul compte, commun à toutes les tablettes, avec un seul code PIN ;
--   * utilisable UNIQUEMENT quand la tablette n'a pas de connexion (refusé à la connexion en ligne) ;
--   * usage de base : compter / corriger le stock, créer de nouveaux articles ;
--   * ses écritures sont envoyées au serveur au retour de la connexion (POST /api/sync/push).
-- C'est le seul compte dont l'empreinte PIN est envoyée aux tablettes.

ALTER TABLE roles ADD COLUMN is_offline BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN is_offline_account BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX roles_one_offline ON roles ((TRUE)) WHERE is_offline;
CREATE UNIQUE INDEX users_one_offline ON users ((TRUE)) WHERE is_offline_account;
