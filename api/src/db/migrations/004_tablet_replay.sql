-- Identifiants des requêtes chiffrées déjà reçues (canal tablette, POST /api/tablet).
-- Stockés en base, et non en mémoire : un message capturé ne peut pas être rejoué après un
-- redémarrage de l'API ni sur une autre instance. Gardés le temps de la fenêtre d'horodatage (± 5 min).
CREATE TABLE tablet_seen_requests (
  request_id  UUID PRIMARY KEY,
  expires_at  TIMESTAMPTZ NOT NULL
);
CREATE INDEX tablet_seen_requests_expires ON tablet_seen_requests (expires_at);
