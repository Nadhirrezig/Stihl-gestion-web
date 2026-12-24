-- Schéma serveur v1 : reprise du schéma v3 de l'application Android (Room/SQLite)
-- avec les mêmes règles métier, appliquées par PostgreSQL lui-même :
--   * registre des mouvements et journal de scans immuables (aucune modification, aucune suppression) ;
--   * stock jamais négatif, solde = solde avant + delta ;
--   * articles jamais supprimés (archivage), référence et quantité initiale immuables ;
--   * session d'inventaire validée ou annulée verrouillée ;
--   * un seul inventaire ouvert à la fois.
--
-- Ajouts propres au serveur :
--   * row_version : numéro de version global, pour la synchronisation incrémentale (GET /api/sync/pull) ;
--   * client_uuid / device_id / client_created_at : traçabilité des écritures faites hors ligne sur la tablette ;
--   * séquences article_ref_seq / inventory_ref_seq : seul le serveur attribue ART-000001 / INV-00001.

CREATE SEQUENCE sync_version_seq;
CREATE SEQUENCE article_ref_seq;
CREATE SEQUENCE inventory_ref_seq;

CREATE FUNCTION bump_row_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.row_version := nextval('sync_version_seq');
  RETURN NEW;
END $$;

CREATE FUNCTION raise_integrity(code text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING MESSAGE = code, ERRCODE = 'P0001';
END $$;

-- ---------------------------------------------------------------- Rôles et utilisateurs

CREATE TABLE roles (
  id              BIGSERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  is_admin        BOOLEAN NOT NULL DEFAULT FALSE,
  -- Noms des droits accordés (ex. {MANAGE_ARTICLES,STOCK_MOVEMENT}).
  permissions     TEXT[] NOT NULL DEFAULT '{}',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  row_version     BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE users (
  id                  BIGSERIAL PRIMARY KEY,
  display_name        TEXT NOT NULL,
  normalized_name     TEXT NOT NULL UNIQUE,
  role_id             BIGINT NOT NULL REFERENCES roles(id) ON DELETE RESTRICT,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  -- PBKDF2-HMAC-SHA256, 10 000 itérations, 256 bits, sel de 16 octets (Base64) : identique à l'application Android.
  pin_hash            TEXT,
  pin_salt            TEXT,
  must_change_pin     BOOLEAN NOT NULL DEFAULT FALSE,
  failed_pin_attempts INT NOT NULL DEFAULT 0,
  locked_until        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  row_version         BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX users_role_idx ON users(role_id);

-- ---------------------------------------------------------------- Catalogue

CREATE TABLE categories (
  id              BIGSERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  row_version     BIGINT NOT NULL DEFAULT 0
);

CREATE TABLE articles (
  id                     BIGSERIAL PRIMARY KEY,
  reference              TEXT NOT NULL UNIQUE,
  designation            TEXT NOT NULL,
  category_id            BIGINT REFERENCES categories(id) ON DELETE RESTRICT,
  initial_quantity       INT NOT NULL CHECK (initial_quantity >= 0),
  minimum_quantity       INT NOT NULL CHECK (minimum_quantity >= 0),
  -- Solde matérialisé : écrit uniquement par le registre (services/ledger.ts).
  current_quantity       INT NOT NULL CHECK (current_quantity >= 0),
  image_path             TEXT,
  is_active              BOOLEAN NOT NULL DEFAULT TRUE,
  client_uuid            UUID UNIQUE,
  device_id              TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_stock_movement_at TIMESTAMPTZ,
  row_version            BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX articles_category_idx ON articles(category_id);
CREATE INDEX articles_designation_idx ON articles(lower(designation));

CREATE TABLE barcodes (
  id               BIGSERIAL PRIMARY KEY,
  -- Un seul code-barres par article.
  article_id       BIGINT NOT NULL UNIQUE REFERENCES articles(id) ON DELETE RESTRICT,
  raw_value        TEXT NOT NULL,
  normalized_value TEXT NOT NULL UNIQUE,
  symbology        TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  row_version      BIGINT NOT NULL DEFAULT 0
);

-- Un numéro de série normalisé est unique par article.
CREATE TABLE serial_numbers (
  id               BIGSERIAL PRIMARY KEY,
  article_id       BIGINT NOT NULL REFERENCES articles(id) ON DELETE RESTRICT,
  raw_value        TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  status           TEXT NOT NULL CHECK (status IN ('IN_STOCK', 'OUT_OF_STOCK', 'RETIRED')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  row_version      BIGINT NOT NULL DEFAULT 0,
  UNIQUE (article_id, normalized_value)
);
CREATE INDEX serial_numbers_normalized_idx ON serial_numbers(normalized_value);

-- ---------------------------------------------------------------- Inventaire et mouvements

CREATE TABLE inventory_sessions (
  id                        BIGSERIAL PRIMARY KEY,
  reference                 TEXT NOT NULL UNIQUE,
  status                    TEXT NOT NULL CHECK (status IN ('DRAFT', 'IN_PROGRESS', 'REVIEW', 'POSTED', 'CANCELLED')),
  started_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at               TIMESTAMPTZ,
  posted_at                 TIMESTAMPTZ,
  cancelled_at              TIMESTAMPTZ,
  started_by_user_id        BIGINT NOT NULL REFERENCES users(id),
  posted_by_user_id         BIGINT REFERENCES users(id),
  notes                     TEXT,
  include_uncounted_as_zero BOOLEAN NOT NULL DEFAULT FALSE,
  row_version               BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX inventory_sessions_status_idx ON inventory_sessions(status);
-- Un seul inventaire ouvert : il bloque les entrées / sorties.
CREATE UNIQUE INDEX inventory_sessions_one_active ON inventory_sessions ((TRUE)) WHERE status IN ('IN_PROGRESS', 'REVIEW');

CREATE TABLE stock_movements (
  id                      BIGSERIAL PRIMARY KEY,
  article_id              BIGINT NOT NULL REFERENCES articles(id),
  movement_type           TEXT NOT NULL CHECK (movement_type IN
                            ('OPENING_BALANCE', 'STOCK_IN', 'STOCK_OUT', 'RETURN_IN', 'INVENTORY_GAIN', 'INVENTORY_LOSS', 'REVERSAL')),
  quantity                INT NOT NULL CHECK (quantity > 0),
  quantity_delta          INT NOT NULL,
  balance_before          INT NOT NULL,
  balance_after           INT NOT NULL CHECK (balance_after >= 0),
  reason                  TEXT,
  reference_document      TEXT,
  serial_number_id        BIGINT REFERENCES serial_numbers(id),
  inventory_session_id    BIGINT REFERENCES inventory_sessions(id),
  reversal_of_movement_id BIGINT UNIQUE REFERENCES stock_movements(id),
  idempotency_key         TEXT UNIQUE,
  actor_user_id           BIGINT NOT NULL REFERENCES users(id),
  device_id               TEXT,
  client_created_at       TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  row_version             BIGINT NOT NULL DEFAULT 0,
  CHECK (balance_after = balance_before + quantity_delta)
);
CREATE INDEX stock_movements_article_idx ON stock_movements(article_id);
CREATE INDEX stock_movements_created_idx ON stock_movements(created_at);
CREATE INDEX stock_movements_actor_idx ON stock_movements(actor_user_id);
CREATE INDEX stock_movements_serial_idx ON stock_movements(serial_number_id);
CREATE INDEX stock_movements_session_idx ON stock_movements(inventory_session_id);

CREATE TABLE inventory_counts (
  id                   BIGSERIAL PRIMARY KEY,
  session_id           BIGINT NOT NULL REFERENCES inventory_sessions(id),
  article_id           BIGINT NOT NULL REFERENCES articles(id),
  -- Snapshot du stock officiel à l'ouverture de la session.
  theoretical_quantity INT NOT NULL CHECK (theoretical_quantity >= 0),
  counted_quantity     INT NOT NULL DEFAULT 0 CHECK (counted_quantity >= 0),
  -- NULL = article non compté (différent d'un comptage à zéro).
  count_started_at     TIMESTAMPTZ,
  count_last_scan_at   TIMESTAMPTZ,
  row_version          BIGINT NOT NULL DEFAULT 0,
  UNIQUE (session_id, article_id)
);
CREATE INDEX inventory_counts_article_idx ON inventory_counts(article_id);

CREATE TABLE inventory_scan_events (
  id                BIGSERIAL PRIMARY KEY,
  event_uuid        UUID NOT NULL UNIQUE,
  session_id        BIGINT NOT NULL REFERENCES inventory_sessions(id),
  article_id        BIGINT REFERENCES articles(id),
  -- Un code-barres déjà utilisé en inventaire ne peut pas être supprimé.
  barcode_id        BIGINT REFERENCES barcodes(id) ON DELETE RESTRICT,
  serial_number_id  BIGINT REFERENCES serial_numbers(id),
  raw_scanned_value TEXT NOT NULL,
  scan_mode         TEXT NOT NULL CHECK (scan_mode IN ('ARTICLE', 'SERIAL')),
  result            TEXT NOT NULL CHECK (result IN
                      ('ACCEPTED', 'ARTICLE_SELECTED', 'DUPLICATE_SERIAL', 'SERIAL_OTHER_ARTICLE',
                       'UNKNOWN_CODE', 'AMBIGUOUS_SERIAL', 'ARCHIVED_ARTICLE', 'UNDO')),
  -- +1 n° de série accepté, −1 annulation, 0 sinon.
  quantity_delta    INT NOT NULL,
  reason            TEXT,
  cancels_event_id  BIGINT UNIQUE REFERENCES inventory_scan_events(id),
  scanned_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_user_id     BIGINT NOT NULL REFERENCES users(id),
  device_id         TEXT
);
CREATE INDEX inventory_scan_events_session_idx ON inventory_scan_events(session_id);
CREATE INDEX inventory_scan_events_article_idx ON inventory_scan_events(article_id);
CREATE INDEX inventory_scan_events_serial_idx ON inventory_scan_events(serial_number_id);

-- Réglages non sensibles (les compteurs de références sont des séquences PostgreSQL).
CREATE TABLE app_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ---------------------------------------------------------------- Versions de synchronisation

CREATE TRIGGER trg_roles_version BEFORE INSERT OR UPDATE ON roles FOR EACH ROW EXECUTE FUNCTION bump_row_version();
CREATE TRIGGER trg_users_version BEFORE INSERT OR UPDATE ON users FOR EACH ROW EXECUTE FUNCTION bump_row_version();
CREATE TRIGGER trg_categories_version BEFORE INSERT OR UPDATE ON categories FOR EACH ROW EXECUTE FUNCTION bump_row_version();
CREATE TRIGGER trg_articles_version BEFORE INSERT OR UPDATE ON articles FOR EACH ROW EXECUTE FUNCTION bump_row_version();
CREATE TRIGGER trg_barcodes_version BEFORE INSERT OR UPDATE ON barcodes FOR EACH ROW EXECUTE FUNCTION bump_row_version();
CREATE TRIGGER trg_serials_version BEFORE INSERT OR UPDATE ON serial_numbers FOR EACH ROW EXECUTE FUNCTION bump_row_version();
CREATE TRIGGER trg_sessions_version BEFORE INSERT OR UPDATE ON inventory_sessions FOR EACH ROW EXECUTE FUNCTION bump_row_version();
CREATE TRIGGER trg_counts_version BEFORE INSERT OR UPDATE ON inventory_counts FOR EACH ROW EXECUTE FUNCTION bump_row_version();
CREATE TRIGGER trg_movements_version BEFORE INSERT ON stock_movements FOR EACH ROW EXECUTE FUNCTION bump_row_version();

-- Les codes-barres retirés doivent aussi disparaître des tablettes : on garde une trace de la suppression.
CREATE TABLE deleted_rows (
  id          BIGSERIAL PRIMARY KEY,
  table_name  TEXT NOT NULL,
  row_id      BIGINT NOT NULL,
  deleted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  row_version BIGINT NOT NULL DEFAULT nextval('sync_version_seq')
);

CREATE FUNCTION track_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO deleted_rows(table_name, row_id) VALUES (TG_TABLE_NAME, OLD.id);
  RETURN OLD;
END $$;
CREATE TRIGGER trg_barcodes_deleted AFTER DELETE ON barcodes FOR EACH ROW EXECUTE FUNCTION track_delete();
CREATE TRIGGER trg_roles_deleted AFTER DELETE ON roles FOR EACH ROW EXECUTE FUNCTION track_delete();

-- ---------------------------------------------------------------- Contraintes d'intégrité (reprises de IntegrityTriggers.kt)

CREATE FUNCTION articles_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM raise_integrity('ARCHIVER_AU_LIEU_DE_SUPPRIMER');
  END IF;
  IF NEW.reference <> OLD.reference THEN
    PERFORM raise_integrity('REFERENCE_IMMUABLE');
  END IF;
  IF NEW.initial_quantity <> OLD.initial_quantity THEN
    PERFORM raise_integrity('QUANTITE_INITIALE_IMMUABLE');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_articles_guard BEFORE UPDATE OR DELETE ON articles FOR EACH ROW EXECUTE FUNCTION articles_guard();

CREATE FUNCTION immutable_row() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM raise_integrity(TG_ARGV[0]);
  RETURN NULL;
END $$;
CREATE TRIGGER trg_movements_immutable BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION immutable_row('MOUVEMENT_IMMUABLE');
CREATE TRIGGER trg_scans_immutable BEFORE UPDATE OR DELETE ON inventory_scan_events
  FOR EACH ROW EXECUTE FUNCTION immutable_row('SCAN_IMMUABLE');
CREATE TRIGGER trg_users_no_delete BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION immutable_row('DESACTIVER_AU_LIEU_DE_SUPPRIMER');
CREATE TRIGGER trg_categories_no_delete BEFORE DELETE ON categories
  FOR EACH ROW EXECUTE FUNCTION immutable_row('DESACTIVER_AU_LIEU_DE_SUPPRIMER');
CREATE TRIGGER trg_serials_no_delete BEFORE DELETE ON serial_numbers
  FOR EACH ROW EXECUTE FUNCTION immutable_row('NUMERO_DE_SERIE_CONSERVE');
CREATE TRIGGER trg_sessions_no_delete BEFORE DELETE ON inventory_sessions
  FOR EACH ROW EXECUTE FUNCTION immutable_row('INVENTAIRE_CONSERVE');
CREATE TRIGGER trg_counts_no_delete BEFORE DELETE ON inventory_counts
  FOR EACH ROW EXECUTE FUNCTION immutable_row('INVENTAIRE_CONSERVE');

CREATE FUNCTION sessions_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('POSTED', 'CANCELLED') THEN
    PERFORM raise_integrity('SESSION_VERROUILLEE');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_sessions_locked BEFORE UPDATE ON inventory_sessions FOR EACH ROW EXECUTE FUNCTION sessions_locked();

CREATE FUNCTION counts_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT status FROM inventory_sessions WHERE id = NEW.session_id) IN ('POSTED', 'CANCELLED') THEN
    PERFORM raise_integrity('SESSION_VERROUILLEE');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_counts_locked BEFORE UPDATE ON inventory_counts FOR EACH ROW EXECUTE FUNCTION counts_locked();
