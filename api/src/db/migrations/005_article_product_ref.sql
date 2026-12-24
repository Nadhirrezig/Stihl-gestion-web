-- « Ref° » : vraie référence du produit (ex. 0000-007-3600), saisie ou importée, modifiable.
-- Différente de articles.reference (ART-000001), attribuée par le serveur et immuable.
-- Facultative ; deux articles ne peuvent pas avoir la même (majuscules et minuscules confondues).
ALTER TABLE articles ADD COLUMN product_ref TEXT CHECK (product_ref <> '');
CREATE UNIQUE INDEX articles_product_ref_key ON articles (upper(product_ref));
