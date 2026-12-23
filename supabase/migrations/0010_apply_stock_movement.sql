-- BeautyPOS — 0010: make a hand-made stock movement actually move the
-- stock.
--
-- THE BUG THIS FIXES
--
-- pushMovement() in lib/supabase/sync.ts inserted a row into
-- stock_movements and nothing else. For a sale or a refund that is
-- right: complete_sale_inner() and process_refund_inner() already
-- moved inventory inside their own transaction, and drainQueue filters
-- those out so they are not counted twice.
--
-- But the three types it DOES push -- adjust, damage, stocktake -- are
-- the hand-made ones, and they are exactly the ones nothing else
-- moves. So a stocktake correction or a write-off wrote an audit row
-- carrying a balance_after that inventory.quantity then contradicted,
-- and the authoritative on-hand figure never changed. Worse than
-- silent: the till pulls its shelf count from inventory through
-- till_catalogue, so the next refresh pushed the OLD number back onto
-- a till whose local copy was correct. Counted 49, system says 47,
-- and every adjustment after that compounds it.
--
-- Doing it in two client-side writes would not be enough either. The
-- movement and the balance have to land together or not at all, or a
-- failure between them leaves the same drift it is meant to fix. Hence
-- one function.
--
-- IDEMPOTENT: the till sends its own movement id, so replaying a push
-- that already succeeded (a retry after a timeout that actually
-- landed) returns the balance it set rather than moving the stock a
-- second time. This matters more than it looks: the queue retries
-- every thirty seconds and a shop can be offline for an afternoon.
--
-- Run AFTER 0001-0007 (needs assert_own_store from 0007). Safe to re-run.

create or replace function apply_stock_movement(
  p_movement_id uuid,
  p_product_id  uuid,
  p_store_id    uuid,
  p_type        movement_type,
  p_quantity    integer,
  p_reason      text default '',
  p_reference   text default '',
  p_staff_id    uuid default null,
  p_unit_cost   integer default null
)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_balance int;
begin
  -- The same guard the sale and refund wrappers use: SECURITY DEFINER
  -- walks past RLS, so the store has to be checked by hand or a till
  -- could move another shop's stock by passing its id.
  perform assert_own_store(p_store_id);

  -- Only the hand-made kinds. Anything else already moved its own
  -- stock, and letting it through here would double-count.
  if p_type not in ('adjust', 'damage', 'stocktake') then
    raise exception
      'apply_stock_movement is for adjust, damage and stocktake only, not %', p_type
      using errcode = '22023';
  end if;

  if p_quantity = 0 then
    raise exception 'A stock movement of zero is not a movement' using errcode = '22023';
  end if;

  -- Already landed? Give back what it did, change nothing.
  if exists (select 1 from stock_movements m where m.id = p_movement_id) then
    select m.balance_after into v_balance
      from stock_movements m where m.id = p_movement_id;
    return v_balance;
  end if;

  insert into inventory (product_id, store_id, quantity)
  values (p_product_id, p_store_id, p_quantity)
  on conflict (product_id, store_id) do update
     set quantity   = inventory.quantity + p_quantity,
         updated_at = now()
  returning quantity into v_balance;

  insert into stock_movements
    (id, product_id, store_id, type, quantity, balance_after,
     reason, reference, staff_id, unit_cost)
  values
    (p_movement_id, p_product_id, p_store_id, p_type, p_quantity, v_balance,
     coalesce(p_reason, ''), coalesce(p_reference, ''), p_staff_id, p_unit_cost);

  return v_balance;
end;
$function$;

comment on function apply_stock_movement is
  'Move stock and record why, in one transaction. Hand-made movements only (adjust, damage, stocktake); sales and refunds move their own. Idempotent on the movement id.';

revoke all on function apply_stock_movement(uuid, uuid, uuid, movement_type, integer, text, text, uuid, integer) from public, anon;
grant execute on function apply_stock_movement(uuid, uuid, uuid, movement_type, integer, text, text, uuid, integer) to authenticated;
