-- BeautyPOS — 0009: let a session ask whether its own staff record is
-- still active.
--
-- THE BUG THIS EXISTS FOR
--
-- verify_pin() checks `and s.is_active`, so deactivating someone stops
-- their PIN at the till straight away. Back-office sign-in checked
-- nothing of the kind: it authenticates against Supabase Auth and
-- reads the role out of app_metadata in the JWT, and no policy or
-- function looked at staff.is_active. So "deactivate" stopped a person
-- selling and left their laptop access untouched — cost prices,
-- reports, Settings, staff management — until the Auth user itself was
-- deleted by hand.
--
-- staff has no RLS policy at all (0006, section 11), so a browser
-- cannot read its own row to check. Hence this: security definer,
-- scoped to the caller, returning nothing but their own standing.
--
-- Run AFTER 0001-0006 (needs app_store_id()). Safe to re-run.

create or replace function my_staff_status()
 returns table (id uuid, full_name text, role staff_role, is_active boolean)
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  select s.id, s.full_name, s.role, s.is_active
    from staff s
   where s.auth_user_id = auth.uid()
     and s.store_id = app_store_id()
   limit 1;
$function$;

comment on function my_staff_status is
  'The calling session''s own staff record: name, role, and whether it is still active. No other row is reachable.';

revoke all on function my_staff_status() from public, anon;
grant execute on function my_staff_status() to authenticated;
