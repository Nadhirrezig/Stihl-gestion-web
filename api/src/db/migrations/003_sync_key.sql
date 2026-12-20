-- Clé de synchronisation des tablettes (« sync-key », décision de nadhir, 2026-12-20) :
--   * générée par un administrateur dans le site web (Paramètres) ;
--   * chiffre tous les échanges tablette ↔ serveur (AES-256-GCM) ;
--   * une nouvelle clé remplace l'ancienne IMMÉDIATEMENT : une seule clé active à la fois.
-- La clé elle-même est stockée chiffrée (secret SYNC_KEY_SECRET, à défaut JWT_SECRET) ; seule son
-- empreinte (key_id) est en clair.

CREATE TABLE sync_keys (
  id          BIGSERIAL PRIMARY KEY,
  key_id      TEXT NOT NULL UNIQUE,
  sealed_key  TEXT NOT NULL,
  created_by  BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at  TIMESTAMPTZ
);
CREATE UNIQUE INDEX sync_keys_one_active ON sync_keys ((TRUE)) WHERE revoked_at IS NULL;

-- Tablettes vues par le serveur (dernier échange chiffré), pour savoir lesquelles reconfigurer.
CREATE TABLE sync_devices (
  device_id     TEXT PRIMARY KEY,
  key_id        TEXT NOT NULL,
  last_user_id  BIGINT REFERENCES users(id) ON DELETE SET NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
