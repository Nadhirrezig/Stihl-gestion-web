-- Entrées par « N° Facture achat » et stock par quantité (décision de nadhir, 2026-12-24) :
--   * un article se compte par quantité ; le n° de série par pièce devient une option de l'article (machines) ;
--   * un administrateur ou un responsable crée le document avec son seul numéro ;
--   * l'utilisateur de la tablette scanne : 1er scan = nouvelle ligne, même code encore = +1, puis envoie ;
--   * l'administrateur confirme (le stock est mis à jour) ou renvoie le document à corriger.

-- ---------------------------------------------------------------- Articles : par quantité ou par n° de série

ALTER TABLE articles ADD COLUMN track_serials BOOLEAN NOT NULL DEFAULT FALSE;
-- Les articles qui ont déjà des n° de série gardent leur suivi.
UPDATE articles a SET track_serials = TRUE WHERE EXISTS (SELECT 1 FROM serial_numbers s WHERE s.article_id = a.id);

-- ---------------------------------------------------------------- Documents « Facture achat »

CREATE TABLE purchase_documents (
  id                   BIGSERIAL PRIMARY KEY,
  number               TEXT NOT NULL,
  normalized_number    TEXT NOT NULL,
  -- COUNTING : à compter sur la tablette ; SUBMITTED : à vérifier ; POSTED : en stock ; CANCELLED : annulé.
  status               TEXT NOT NULL DEFAULT 'COUNTING' CHECK (status IN ('COUNTING', 'SUBMITTED', 'POSTED', 'CANCELLED')),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by_user_id   BIGINT NOT NULL REFERENCES users(id),
  submitted_at         TIMESTAMPTZ,
  submitted_by_user_id BIGINT REFERENCES users(id),
  -- Dernier renvoi à corriger, avec son motif.
  returned_at          TIMESTAMPTZ,
  returned_by_user_id  BIGINT REFERENCES users(id),
  return_note          TEXT,
  posted_at            TIMESTAMPTZ,
  posted_by_user_id    BIGINT REFERENCES users(id),
  cancelled_at         TIMESTAMPTZ,
  cancelled_by_user_id BIGINT REFERENCES users(id)
);
-- Un numéro ne sert qu'une fois ; celui d'un document annulé (faute de frappe) peut être repris.
CREATE UNIQUE INDEX purchase_documents_number_key ON purchase_documents (normalized_number) WHERE status <> 'CANCELLED';
CREATE INDEX purchase_documents_status_idx ON purchase_documents (status);

CREATE TABLE purchase_lines (
  id                 BIGSERIAL PRIMARY KEY,
  document_id        BIGINT NOT NULL REFERENCES purchase_documents(id),
  article_id         BIGINT NOT NULL REFERENCES articles(id),
  -- Article suivi par n° de série : toujours égal au nombre de n° de la ligne.
  quantity           INT NOT NULL CHECK (quantity > 0),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by_user_id BIGINT NOT NULL REFERENCES users(id),
  UNIQUE (document_id, article_id)
);
CREATE INDEX purchase_lines_article_idx ON purchase_lines (article_id);

CREATE TABLE purchase_line_serials (
  id               BIGSERIAL PRIMARY KEY,
  line_id          BIGINT NOT NULL REFERENCES purchase_lines(id) ON DELETE CASCADE,
  raw_value        TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (line_id, normalized_value)
);

-- Identifiants des scans déjà comptés : renvoyer un scan après une coupure ne compte pas deux fois.
CREATE TABLE purchase_scans (
  event_uuid    UUID PRIMARY KEY,
  document_id   BIGINT NOT NULL REFERENCES purchase_documents(id),
  article_id    BIGINT NOT NULL REFERENCES articles(id),
  actor_user_id BIGINT NOT NULL REFERENCES users(id),
  device_id     TEXT,
  scanned_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE stock_movements ADD COLUMN purchase_document_id BIGINT REFERENCES purchase_documents(id);
CREATE INDEX stock_movements_purchase_idx ON stock_movements (purchase_document_id);

CREATE TRIGGER trg_purchases_no_delete BEFORE DELETE ON purchase_documents
  FOR EACH ROW EXECUTE FUNCTION immutable_row('FACTURE_CONSERVEE');

CREATE FUNCTION purchases_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('POSTED', 'CANCELLED') THEN
    PERFORM raise_integrity('FACTURE_VERROUILLEE');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_purchases_locked BEFORE UPDATE ON purchase_documents FOR EACH ROW EXECUTE FUNCTION purchases_locked();

-- Les lignes ne changent que pendant le comptage.
CREATE FUNCTION purchase_lines_locked() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  document BIGINT := CASE WHEN TG_OP = 'DELETE' THEN OLD.document_id ELSE NEW.document_id END;
BEGIN
  IF (SELECT status FROM purchase_documents WHERE id = document) <> 'COUNTING' THEN
    PERFORM raise_integrity('FACTURE_VERROUILLEE');
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER trg_purchase_lines_locked BEFORE INSERT OR UPDATE OR DELETE ON purchase_lines
  FOR EACH ROW EXECUTE FUNCTION purchase_lines_locked();

-- ---------------------------------------------------------------- Inventaire : nombre saisi à la main

ALTER TABLE inventory_scan_events DROP CONSTRAINT inventory_scan_events_result_check;
ALTER TABLE inventory_scan_events ADD CONSTRAINT inventory_scan_events_result_check CHECK (result IN
  ('ACCEPTED', 'ARTICLE_SELECTED', 'DUPLICATE_SERIAL', 'SERIAL_OTHER_ARTICLE',
   'UNKNOWN_CODE', 'AMBIGUOUS_SERIAL', 'ARCHIVED_ARTICLE', 'UNDO', 'MANUAL'));

-- ---------------------------------------------------------------- Droits

-- Responsable : entrée sans document et création des factures. Confirmer reste à l'administrateur,
-- qui peut donner ce droit dans Rôles.
UPDATE roles SET permissions = permissions || '{DIRECT_STOCK_IN,PURCHASE_CREATE}', updated_at = now()
 WHERE normalized_name = 'responsable' AND NOT is_admin AND NOT is_offline;
UPDATE roles SET permissions = permissions || '{DIRECT_STOCK_IN,PURCHASE_CREATE,PURCHASE_CONFIRM}', updated_at = now()
 WHERE is_admin;
