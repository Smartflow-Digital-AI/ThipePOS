-- BeautyPOS — 0007: the functions that only ever existed in the live
-- database.
--
-- complete_sale_v2 / process_refund_v2 are what lib/supabase/sync.ts
-- actually calls on every sale and every refund. They were created by
-- hand in the Supabase SQL editor and never committed, so the repo
-- described a sync path the code does not use. Dumped with
-- pg_get_functiondef from the live project and recorded here.
--
-- The _v2 wrappers exist because the _inner functions are SECURITY
-- DEFINER and therefore walk straight past RLS. The wrapper calls
-- assert_own_store() first so a till cannot write a sale into another
-- shop by passing a different p_store_id.
--
-- Run AFTER 0001–0006 (needs app_store_id(), app_role(),
-- reconcile_stock_alert(), redeem_voucher()). Safe to re-run.

-- 1. Claim guards ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.assert_own_store(p_store_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
begin
  if app_store_id() is null or app_role() = '' then
    raise exception 'not signed in to a shop' using errcode = '42501';
  end if;
  if p_store_id is distinct from app_store_id() then
    raise exception 'that is not your shop' using errcode = '42501';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select app_role() = 'admin';
$function$;

CREATE OR REPLACE FUNCTION public.is_office()
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select app_role() in ('manager', 'admin', 'stock_controller');
$function$;

CREATE OR REPLACE FUNCTION public.is_store_member(p_store uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  select p_store is not null and p_store = app_store_id() and app_role() <> '';
$function$;

-- 2. Till sessions ---------------------------------------------------
CREATE OR REPLACE FUNCTION public.open_till_session(p_session_id uuid, p_till_id uuid, p_store_id uuid, p_opened_by uuid, p_opening_float integer, p_opened_at timestamp with time zone DEFAULT now())
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform assert_own_store(p_store_id);
  insert into till_sessions (id, till_id, store_id, opened_by, opening_float, opened_at)
  values (p_session_id, p_till_id, p_store_id, p_opened_by, p_opening_float, p_opened_at)
  on conflict (id) do nothing;
  return p_session_id;
end;
$function$;

-- 3. Sales -----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_sale_inner(p_sale_id uuid, p_sale_number text, p_store_id uuid, p_till_id uuid, p_till_session_id uuid, p_cashier_id uuid, p_customer_email text, p_subtotal integer, p_discount_total integer, p_tax_total integer, p_total integer, p_items jsonb, p_payments jsonb)
 RETURNS TABLE(sale_id uuid, sale_number text, already_existed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_item    jsonb;
  v_payment jsonb;
  v_balance int;
begin
  if exists (select 1 from sales s where s.id = p_sale_id) then
    return query select p_sale_id, p_sale_number, true;
    return;
  end if;

  insert into sales (id, sale_number, store_id, till_id, till_session_id, cashier_id,
                     customer_email, subtotal, discount_total, tax_total, total)
  values (p_sale_id, p_sale_number, p_store_id, p_till_id, p_till_session_id, p_cashier_id,
          nullif(trim(p_customer_email), ''),
          p_subtotal, p_discount_total, p_tax_total, p_total);

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into sale_items (sale_id, product_id, name, sku, unit_price, qty, discount, line_total)
    values (p_sale_id, (v_item->>'product_id')::uuid, v_item->>'name', v_item->>'sku',
            (v_item->>'unit_price')::int, (v_item->>'qty')::int,
            coalesce((v_item->>'discount')::int, 0), (v_item->>'line_total')::int);

    insert into inventory (product_id, store_id, quantity)
    values ((v_item->>'product_id')::uuid, p_store_id, -(v_item->>'qty')::int)
    on conflict (product_id, store_id) do update
       set quantity   = inventory.quantity - (v_item->>'qty')::int,
           updated_at = now()
    returning quantity into v_balance;

    insert into stock_movements (product_id, store_id, type, quantity, balance_after,
                                 reference, staff_id)
    values ((v_item->>'product_id')::uuid, p_store_id, 'sale',
            -(v_item->>'qty')::int, v_balance, p_sale_number, p_cashier_id);

    perform reconcile_stock_alert(p_store_id, (v_item->>'product_id')::uuid, p_sale_number);
  end loop;

  for v_payment in select * from jsonb_array_elements(p_payments)
  loop
    insert into payments (sale_id, method, amount, card_reference, card_last4, card_brand, voucher_code)
    values (p_sale_id, v_payment->>'method', (v_payment->>'amount')::int,
            v_payment->>'card_reference', v_payment->>'card_last4',
            v_payment->>'card_brand', v_payment->>'voucher_code');

    if v_payment->>'method' = 'voucher' and v_payment->>'voucher_code' is not null then
      perform redeem_voucher(v_payment->>'voucher_code', (v_payment->>'amount')::int);
    end if;
  end loop;

  return query select p_sale_id, p_sale_number, false;
end;
$function$;

CREATE OR REPLACE FUNCTION public.complete_sale_v2(p_sale_id uuid, p_sale_number text, p_store_id uuid, p_till_id uuid, p_till_session_id uuid, p_cashier_id uuid, p_customer_email text, p_subtotal integer, p_discount_total integer, p_tax_total integer, p_total integer, p_items jsonb, p_payments jsonb)
 RETURNS TABLE(sale_id uuid, sale_number text, already_existed boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- The guard RLS cannot apply, because the inner function is
  -- SECURITY DEFINER and walks straight past every policy.
  perform assert_own_store(p_store_id);
  return query select * from complete_sale_inner(
    p_sale_id, p_sale_number, p_store_id, p_till_id, p_till_session_id,
    p_cashier_id, p_customer_email, p_subtotal, p_discount_total,
    p_tax_total, p_total, p_items, p_payments);
end;
$function$;

-- 4. Refunds ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_refund_inner(p_refund_id uuid, p_refund_number text, p_sale_id uuid, p_store_id uuid, p_till_id uuid, p_till_session_id uuid, p_staff_id uuid, p_reason text, p_method text, p_card_reference text, p_items jsonb, p_voucher_code text DEFAULT NULL::text, p_voucher_years integer DEFAULT 3)
 RETURNS TABLE(refund_id uuid, refund_number text, refund_total integer, voucher_code text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_item       jsonb;
  v_total      int := 0;
  v_sold       int;
  v_already    int;
  v_qty        int;
  v_sold_units int;
  v_ret_units  int;
  v_voucher    text := null;
  v_balance    int;
begin
  if exists (select 1 from refunds r where r.id = p_refund_id) then
    select r.total, r.credit_note_code into v_total, v_voucher
      from refunds r where r.id = p_refund_id;
    return query select p_refund_id, p_refund_number, v_total, v_voucher;
    return;
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_qty := (v_item->>'qty')::int;

    select coalesce(sum(si.qty), 0) into v_sold
      from sale_items si
     where si.sale_id = p_sale_id
       and si.product_id = (v_item->>'product_id')::uuid;

    select coalesce(sum(ri.qty), 0) into v_already
      from refund_items ri
      join refunds r on r.id = ri.refund_id
     where r.sale_id = p_sale_id
       and ri.product_id = (v_item->>'product_id')::uuid;

    if v_qty <= 0 then
      raise exception 'Refund quantity must be positive';
    end if;

    if v_already + v_qty > v_sold then
      raise exception
        'Cannot refund % of product % — only % were sold and % already returned',
        v_qty, v_item->>'name', v_sold, v_already;
    end if;

    v_total := v_total + (v_item->>'amount')::int;
  end loop;

  if v_total <= 0 then
    raise exception 'Refund total must be positive';
  end if;

  if p_method = 'store_credit' then
    v_voucher := coalesce(p_voucher_code, 'GB-' || upper(substr(md5(random()::text), 1, 8)));
  end if;

  insert into refunds (id, refund_number, sale_id, store_id, till_id, till_session_id,
                       staff_id, credit_note_code, total, reason, method, card_reference)
  values (p_refund_id, p_refund_number, p_sale_id, p_store_id, p_till_id, p_till_session_id,
          p_staff_id, v_voucher, v_total, p_reason, p_method, p_card_reference);

  if v_voucher is not null then
    insert into credit_notes (code, store_id, refund_id, amount, remaining, expires_at)
    values (v_voucher, p_store_id, p_refund_id, v_total, v_total,
            now() + make_interval(years => p_voucher_years))
    on conflict (code) do nothing;
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into refund_items (refund_id, product_id, name, sku, unit_price, qty, amount, restock)
    values (p_refund_id, (v_item->>'product_id')::uuid, v_item->>'name', v_item->>'sku',
            (v_item->>'unit_price')::int, (v_item->>'qty')::int,
            (v_item->>'amount')::int, coalesce((v_item->>'restock')::boolean, true));

    insert into inventory (product_id, store_id, quantity)
    values ((v_item->>'product_id')::uuid, p_store_id, (v_item->>'qty')::int)
    on conflict (product_id, store_id) do update
       set quantity   = inventory.quantity + (v_item->>'qty')::int,
           updated_at = now()
    returning quantity into v_balance;

    insert into stock_movements (product_id, store_id, type, quantity, balance_after,
                                 reason, reference, staff_id)
    values ((v_item->>'product_id')::uuid, p_store_id, 'refund',
            (v_item->>'qty')::int, v_balance, p_reason, p_refund_number, p_staff_id);

    if not coalesce((v_item->>'restock')::boolean, true) then
      update inventory
         set quantity = quantity - (v_item->>'qty')::int, updated_at = now()
       where product_id = (v_item->>'product_id')::uuid and store_id = p_store_id
      returning quantity into v_balance;

      insert into stock_movements (product_id, store_id, type, quantity, balance_after,
                                   reason, reference, staff_id)
      values ((v_item->>'product_id')::uuid, p_store_id, 'damage',
              -(v_item->>'qty')::int, v_balance,
              'Returned damaged — not resaleable', p_refund_number, p_staff_id);
    end if;

    perform reconcile_stock_alert(p_store_id, (v_item->>'product_id')::uuid, p_refund_number);
  end loop;

  select coalesce(sum(qty),0) into v_sold_units from sale_items where sale_id = p_sale_id;
  select coalesce(sum(ri.qty),0) into v_ret_units
    from refund_items ri join refunds r on r.id = ri.refund_id
   where r.sale_id = p_sale_id;

  update sales
     set status = case when v_ret_units >= v_sold_units then 'refunded'
                       else 'partially_refunded' end
   where id = p_sale_id;

  return query select p_refund_id, p_refund_number, v_total, v_voucher;
end;
$function$;

CREATE OR REPLACE FUNCTION public.process_refund_v2(p_refund_id uuid, p_refund_number text, p_sale_id uuid, p_store_id uuid, p_till_id uuid, p_till_session_id uuid, p_staff_id uuid, p_reason text, p_method text, p_card_reference text, p_items jsonb, p_voucher_code text DEFAULT NULL::text, p_voucher_years integer DEFAULT 3)
 RETURNS TABLE(refund_id uuid, refund_number text, refund_total integer, voucher_code text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  perform assert_own_store(p_store_id);
  return query select * from process_refund_inner(
    p_refund_id, p_refund_number, p_sale_id, p_store_id, p_till_id,
    p_till_session_id, p_staff_id, p_reason, p_method, p_card_reference,
    p_items, p_voucher_code, p_voucher_years);
end;
$function$;
