-- BeautyPOS — 0008: give the till a discount floor it can actually
-- enforce.
--
-- THE BUG THIS FIXES
--
-- components/pos/LineDiscount.tsx computes its floor as
-- cost_price * qty. The till reads till_catalogue, which has no
-- cost_price column on purpose, so catalogue.ts fills cost_price with
-- 0 — an honest placeholder that silently turned the floor into zero.
-- maxDiscount became the whole line total and the "below what the shop
-- paid" warning could never fire. A manager could discount any line to
-- R0.00.
--
-- WHY NOT VALIDATE IN complete_sale_v2 INSTEAD
--
-- Because the till is offline-first. By the time pushSale() runs the
-- customer has paid and left. A raise in the sale function would make
-- pushSale() fail forever, so the sale would never reach the books and
-- the queue would grow with nobody watching. A guard that loses sales
-- is worse than the hole it closes. The floor has to be enforceable
-- BEFORE the sale, which means the till needs the number.
--
-- WHAT THIS EXPOSES, STATED PLAINLY
--
-- max_discount is sell_price - cost_price. Anyone who can read this
-- view can work out cost by subtraction. That is a real reduction in
-- what a till account knows, and it is the unavoidable price of
-- enforcing a cost floor on the client. It is kept in its OWN view, so
-- till_catalogue still carries no cost information and a future
-- decision to drop this guard is one DROP VIEW away.
--
-- If that trade is not acceptable, the alternative is a flat
-- percentage cap held in `settings`, which leaks nothing but is not
-- the true cost floor. That is a business decision, not a technical
-- one.

create or replace view till_discount_floor as
  select
    p.id                                              as product_id,
    greatest(p.sell_price - p.cost_price, 0)          as max_discount
  from products p
  where p.is_active;

comment on view till_discount_floor is
  'Per-unit cap on a line discount, for the till. Reveals cost by subtraction from sell_price — see 0008.';

-- Same reach as the rest of the catalogue: any signed-in staff member.
grant select on till_discount_floor to authenticated;

-- anon stays shut out, exactly as 0006 left it.
revoke all on till_discount_floor from anon;
