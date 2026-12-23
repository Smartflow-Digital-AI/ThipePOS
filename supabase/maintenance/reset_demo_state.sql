-- ═══════════════════════════════════════════════════════════════
--  RESET TO A CLEAN DEMO STATE
--  Wipes all transactional data and the product catalogue, then
--  puts back 4 clearly-marked dummy products for testing.
--
--  ⚠ NOT A MIGRATION. Deliberately kept out of supabase/migrations/
--  and unnumbered: a numbered file beginning `delete from sales`
--  would destroy live trading data the first time someone replays
--  the migrations in order on a restored project.
--
--  Run by hand, in the SQL editor, only against a project you are
--  certain carries no real sales.
-- ═══════════════════════════════════════════════════════════════

begin;

-- 1. Transactional data, children first ---------------------------
delete from refund_items;
delete from refunds;
delete from payments;
delete from sale_items;
delete from sales;
delete from credit_notes;
delete from delivery_lines;
delete from deliveries;
delete from overrides;
delete from till_sessions;
delete from stock_movements;
delete from stock_alert_reads;
delete from stock_alerts;
delete from loyalty_ledger;
delete from loyalty_members;
delete from login_events;
delete from purchase_order_items;
delete from purchase_orders;

-- 2. The whole catalogue ------------------------------------------
delete from inventory;
delete from products;

-- 3. Slip numbers start fresh -------------------------------------
alter sequence sale_number_seq   restart with 1000;
alter sequence refund_number_seq restart with 2000;
alter sequence voucher_seq       restart with 1;
alter sequence grn_seq           restart with 500;

-- 4. Four dummy products ------------------------------------------
insert into categories (name) values ('Test Data')
  on conflict (name) do nothing;
insert into brands (name) values ('DUMMY — NOT REAL STOCK')
  on conflict (name) do nothing;

insert into products
  (sku, barcode, name, variant, category_id, brand_id,
   cost_price, sell_price, reorder_level, is_active)
values
  ('DUMMY-001', '6000000000011', '[DUMMY] Gel Polish',     'Ruby Red 15ml',
    (select id from categories where name = 'Test Data'),
    (select id from brands     where name = 'DUMMY — NOT REAL STOCK'),
    4500, 12900, 10, true),
  ('DUMMY-002', '6000000000028', '[DUMMY] Hair Treatment', 'Argan Oil 100ml',
    (select id from categories where name = 'Test Data'),
    (select id from brands     where name = 'DUMMY — NOT REAL STOCK'),
    8000, 19900, 10, true),
  ('DUMMY-003', '6000000000035', '[DUMMY] Lash Glue',      'Clear 5ml',
    (select id from categories where name = 'Test Data'),
    (select id from brands     where name = 'DUMMY — NOT REAL STOCK'),
    2500,  7900, 10, true),
  ('DUMMY-004', '6000000000042', '[DUMMY] Nail File',      '180 grit',
    (select id from categories where name = 'Test Data'),
    (select id from brands     where name = 'DUMMY — NOT REAL STOCK'),
     500,  1900, 10, true);

-- 5. Opening stock of 50 each, with a movement row ----------------
insert into inventory (product_id, store_id, quantity)
select p.id, (select id from stores order by created_at limit 1), 50
  from products p;

insert into stock_movements
  (product_id, store_id, type, quantity, balance_after, reason, reference)
select p.id, (select id from stores order by created_at limit 1),
       'stocktake', 50, 50, 'Dummy opening stock', 'RESET'
  from products p;

commit;
