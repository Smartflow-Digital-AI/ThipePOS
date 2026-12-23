-- BeautyPOS — 0006: turn Row Level Security on.
-- Run AFTER 0001–0005. Safe to re-run.

-- 0. The claim helpers must already exist -------------------------
do $$
begin
  if to_regprocedure('public.app_store_id()') is null
     or to_regprocedure('public.app_role()') is null then
    raise exception 'app_store_id() and app_role() are missing. Run 0004 and 0005 first.';
  end if;
end $$;

-- 1. Enable RLS on everything in public ---------------------------
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

-- 2. anon gets nothing --------------------------------------------
revoke all on all tables in schema public from anon;
grant usage on schema public to anon, authenticated;

-- 3. Reference data: staff read, management writes ----------------
drop policy if exists staff_read_products on products;
create policy staff_read_products on products
  for select to authenticated using (true);

drop policy if exists manage_products on products;
create policy manage_products on products
  for all to authenticated
  using      (app_role() in ('admin', 'manager'))
  with check (app_role() in ('admin', 'manager'));

drop policy if exists staff_read_categories on categories;
create policy staff_read_categories on categories
  for select to authenticated using (true);

drop policy if exists manage_categories on categories;
create policy manage_categories on categories
  for insert to authenticated
  with check (app_role() in ('admin', 'manager'));

drop policy if exists staff_read_brands on brands;
create policy staff_read_brands on brands
  for select to authenticated using (true);

drop policy if exists manage_brands on brands;
create policy manage_brands on brands
  for insert to authenticated
  with check (app_role() in ('admin', 'manager'));

-- 4. The shop itself ----------------------------------------------
drop policy if exists own_store on stores;
create policy own_store on stores
  for select to authenticated using (id = app_store_id());

drop policy if exists own_tills on tills;
create policy own_tills on tills
  for select to authenticated using (store_id = app_store_id());

-- 5. Stock ---------------------------------------------------------
drop policy if exists own_store_inventory on inventory;
create policy own_store_inventory on inventory
  for all to authenticated
  using      (store_id = app_store_id())
  with check (store_id = app_store_id());

drop policy if exists own_store_movements on stock_movements;
create policy own_store_movements on stock_movements
  for all to authenticated
  using      (store_id = app_store_id())
  with check (store_id = app_store_id());

drop policy if exists own_store_alerts on stock_alerts;
create policy own_store_alerts on stock_alerts
  for all to authenticated
  using      (store_id = app_store_id())
  with check (store_id = app_store_id());

drop policy if exists own_store_alert_reads on stock_alert_reads;
create policy own_store_alert_reads on stock_alert_reads
  for all to authenticated using (true) with check (true);

-- 6. Deliveries -----------------------------------------------------
drop policy if exists own_store_deliveries on deliveries;
create policy own_store_deliveries on deliveries
  for all to authenticated
  using      (store_id = app_store_id())
  with check (store_id = app_store_id());

drop policy if exists own_delivery_lines on delivery_lines;
create policy own_delivery_lines on delivery_lines
  for all to authenticated
  using (exists (select 1 from deliveries d
                  where d.id = delivery_lines.delivery_id
                    and d.store_id = app_store_id()));

-- 7. Till sessions, overrides, logins -------------------------------
drop policy if exists own_store_sessions on till_sessions;
create policy own_store_sessions on till_sessions
  for all to authenticated
  using      (store_id = app_store_id())
  with check (store_id = app_store_id());

drop policy if exists own_store_overrides on overrides;
create policy own_store_overrides on overrides
  for all to authenticated
  using      (store_id = app_store_id())
  with check (store_id = app_store_id());

drop policy if exists own_store_logins on login_events;
create policy own_store_logins on login_events
  for all to authenticated
  using      (store_id = app_store_id())
  with check (store_id = app_store_id());

-- 8. Sales, refunds, money ------------------------------------------
drop policy if exists own_store_sales on sales;
create policy own_store_sales on sales
  for all to authenticated
  using      (store_id = app_store_id())
  with check (store_id = app_store_id());

drop policy if exists own_sale_items on sale_items;
create policy own_sale_items on sale_items
  for all to authenticated
  using (exists (select 1 from sales s
                  where s.id = sale_items.sale_id
                    and s.store_id = app_store_id()));

drop policy if exists own_payments on payments;
create policy own_payments on payments
  for all to authenticated
  using (exists (select 1 from sales s
                  where s.id = payments.sale_id
                    and s.store_id = app_store_id()));

drop policy if exists own_store_refunds on refunds;
create policy own_store_refunds on refunds
  for all to authenticated
  using      (store_id = app_store_id())
  with check (store_id = app_store_id());

drop policy if exists own_refund_items on refund_items;
create policy own_refund_items on refund_items
  for all to authenticated
  using (exists (select 1 from refunds r
                  where r.id = refund_items.refund_id
                    and r.store_id = app_store_id()));

drop policy if exists own_store_vouchers on credit_notes;
create policy own_store_vouchers on credit_notes
  for select to authenticated using (store_id = app_store_id());

-- 9. Loyalty ---------------------------------------------------------
drop policy if exists own_store_loyalty_members on loyalty_members;
create policy own_store_loyalty_members on loyalty_members
  for all to authenticated
  using      (store_id = app_store_id())
  with check (store_id = app_store_id());

drop policy if exists own_store_loyalty_ledger on loyalty_ledger;
create policy own_store_loyalty_ledger on loyalty_ledger
  for all to authenticated
  using      (store_id = app_store_id())
  with check (store_id = app_store_id());

-- 10. Suppliers, purchase orders, settings ---------------------------
drop policy if exists manage_suppliers on suppliers;
create policy manage_suppliers on suppliers
  for all to authenticated
  using      (app_role() in ('admin', 'manager'))
  with check (app_role() in ('admin', 'manager'));

drop policy if exists own_store_pos on purchase_orders;
create policy own_store_pos on purchase_orders
  for all to authenticated
  using      (store_id = app_store_id() and app_role() in ('admin', 'manager'))
  with check (store_id = app_store_id() and app_role() in ('admin', 'manager'));

drop policy if exists own_po_items on purchase_order_items;
create policy own_po_items on purchase_order_items
  for all to authenticated
  using (exists (select 1 from purchase_orders po
                  where po.id = purchase_order_items.po_id
                    and po.store_id = app_store_id()));

drop policy if exists read_settings on settings;
create policy read_settings on settings
  for select to authenticated using (true);

drop policy if exists manage_settings on settings;
create policy manage_settings on settings
  for all to authenticated
  using      (app_role() = 'admin')
  with check (app_role() = 'admin');

-- 11. staff: deliberately NO policy.
-- Reads go through the staff_directory view (no pin_hash column),
-- writes through save_staff() / set_staff_active() from 0005, both
-- security definer with assert_admin() inside. So pin_hash is
-- unreachable from the browser even with an admin session.
