-- ═══════════════════════════════════════════════════════════════
--  BeautyPOS — 0011: a product may have no SKU
--
--  THE BUG THIS EXISTS FOR
--
--  products.sku was `text not null unique`, and saveProduct() wrote
--  draft.sku.trim() — so a product with no code was stored as the
--  empty string. A unique index allows many NULLs but only ONE ''.
--  The first product without a SKU saved; the second and every one
--  after failed with products_sku_key.
--
--  Nobody hit it while products were added one at a time with codes.
--  The first bulk import did: 1,371 of 1,814 products had no supplier
--  code of their own, one got in, 1,370 were rejected.
--
--  The barcode column already had exactly this fixed — blank barcodes
--  are written as NULL for the same reason. SKU was missed.
--
--  A SKU is optional in the UI ("your own code, if you use one"), so
--  the column should always have allowed NULL. Uniqueness stays: two
--  products may both have no SKU, but no two may share one.
--
--  Safe to re-run. Run AFTER 0001.
-- ═══════════════════════════════════════════════════════════════

alter table products alter column sku drop not null;

-- Any '' already written is "no SKU", and only one can exist.
update products set sku = null where sku = '';

-- The search index concatenated sku directly, and `a || NULL` is NULL
-- in Postgres — so a product with no SKU would vanish from search
-- entirely the moment the column went nullable.
drop index if exists products_search_idx;
create index products_search_idx on products
  using gin (to_tsvector('simple',
    name || ' ' || coalesce(variant, '') || ' ' || coalesce(sku, '')));
