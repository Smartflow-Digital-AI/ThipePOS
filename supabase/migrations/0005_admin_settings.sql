-- ═══════════════════════════════════════════════════════════════════
--  0005 — the owner manages her own shop
--
--  Two problems, one fix.
--
--  1. SECURITY. Staff lived in a compiled TypeScript array, so every
--     PIN and every password shipped inside the public JavaScript
--     bundle. A cashier who viewed source could read the manager's
--     PIN and then approve their own discounts and refunds. PINs now
--     live here, hashed, and the browser never sees one.
--
--  2. SELF-SERVICE. Changing the VAT number or adding a cashier meant
--     editing code and redeploying. Now the admin does both from the
--     Settings screen.
--
--  Everything below is SECURITY DEFINER because the browser holds only
--  the anon key. Each function therefore checks the caller's role and
--  store itself — a definer function that trusts its arguments is a
--  hole straight through RLS.
-- ═══════════════════════════════════════════════════════════════════

set search_path = public, extensions;

-- ─── who is asking ────────────────────────────────────────────────
-- app_role() and app_store_id() already exist and read the JWT's
-- app_metadata, which only the service key can write. Never trust
-- user_metadata here: the token holder can edit it and promote
-- themselves to admin.

create or replace function assert_admin()
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  sid uuid;
begin
  if app_role() <> 'admin' then
    raise exception 'Only an admin may change shop settings'
      using errcode = '42501';
  end if;
  sid := app_store_id();
  if sid is null then
    raise exception 'No store on this session' using errcode = '42501';
  end if;
  return sid;
end;
$$;

revoke all on function assert_admin() from public, anon, authenticated;

-- ─── the shop's own details ───────────────────────────────────────
-- These are what make a slip a valid tax invoice. Blank vat_number is
-- legitimate and the receipt downgrades itself to "SALES RECEIPT" —
-- see renderReceipt() in bridge/escpos.mjs.

create or replace function save_store_details(
  p_name       text,
  p_address    text,
  p_phone      text,
  p_vat_number text
) returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  sid uuid := assert_admin();
begin
  if coalesce(trim(p_name), '') = '' then
    raise exception 'The shop needs a name' using errcode = '22000';
  end if;

  -- A VAT number that is present must look like one. SARS numbers are
  -- 10 digits starting with 4. Printing a malformed one is worse than
  -- printing none, because the slip then claims to be a tax invoice.
  if coalesce(trim(p_vat_number), '') <> ''
     and trim(p_vat_number) !~ '^4[0-9]{9}$' then
    raise exception 'A VAT number must be 10 digits starting with 4'
      using errcode = '22000';
  end if;

  update stores
     set name       = trim(p_name),
         address    = coalesce(trim(p_address), ''),
         phone      = coalesce(trim(p_phone), ''),
         vat_number = coalesce(trim(p_vat_number), '')
   where id = sid;
end;
$$;

revoke all on function save_store_details(text, text, text, text) from public, anon;
grant execute on function save_store_details(text, text, text, text) to authenticated;

-- ─── staff ────────────────────────────────────────────────────────

create or replace function save_staff(
  p_id        uuid,     -- null to create
  p_full_name text,
  p_role      staff_role,
  p_pin       text      -- null or '' leaves an existing PIN alone
) returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  sid uuid := assert_admin();
  rid uuid;
  pin text := nullif(trim(coalesce(p_pin, '')), '');
begin
  if coalesce(trim(p_full_name), '') = '' then
    raise exception 'A staff member needs a name' using errcode = '22000';
  end if;

  if pin is not null and pin !~ '^[0-9]{4}$' then
    raise exception 'A PIN must be exactly 4 digits' using errcode = '22000';
  end if;

  if p_id is null then
    if pin is null then
      raise exception 'A new staff member needs a PIN' using errcode = '22000';
    end if;

    -- Two people sharing a PIN makes the sign-in log a guess, and
    -- every override untraceable.
    if exists (
      select 1 from staff
       where store_id = sid and is_active
         and pin_hash = crypt(pin, pin_hash)
    ) then
      raise exception 'Another active staff member already uses that PIN'
        using errcode = '23505';
    end if;

    insert into staff (store_id, full_name, role, pin_hash, is_active)
    values (sid, trim(p_full_name), p_role, crypt(pin, gen_salt('bf')), true)
    returning id into rid;
    return rid;
  end if;

  -- Editing. The row must belong to THIS store: the id is an argument,
  -- and a definer function that skips this check lets one shop rename
  -- another shop's staff.
  if not exists (select 1 from staff where id = p_id and store_id = sid) then
    raise exception 'No such staff member here' using errcode = '42501';
  end if;

  if pin is not null and exists (
    select 1 from staff
     where store_id = sid and is_active and id <> p_id
       and pin_hash = crypt(pin, pin_hash)
  ) then
    raise exception 'Another active staff member already uses that PIN'
      using errcode = '23505';
  end if;

  update staff
     set full_name = trim(p_full_name),
         role      = p_role,
         pin_hash  = case when pin is null then pin_hash
                          else crypt(pin, gen_salt('bf')) end
   where id = p_id;

  return p_id;
end;
$$;

revoke all on function save_staff(uuid, text, staff_role, text) from public, anon;
grant execute on function save_staff(uuid, text, staff_role, text) to authenticated;

-- Deactivate, never delete. Sales, shifts and overrides reference
-- staff, and a shop that cannot say who rang up a sale last March has
-- no audit trail at all.
create or replace function set_staff_active(p_id uuid, p_active boolean)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  sid uuid := assert_admin();
begin
  if not exists (select 1 from staff where id = p_id and store_id = sid) then
    raise exception 'No such staff member here' using errcode = '42501';
  end if;

  -- A shop with no admin cannot be administered again.
  if p_active = false and (
    select count(*) from staff
     where store_id = sid and is_active and role = 'admin' and id <> p_id
  ) = 0 then
    raise exception 'That is the last active admin — make someone else an admin first'
      using errcode = '23514';
  end if;

  update staff set is_active = p_active where id = p_id;
end;
$$;

revoke all on function set_staff_active(uuid, boolean) from public, anon;
grant execute on function set_staff_active(uuid, boolean) to authenticated;

-- ─── the list the app renders ─────────────────────────────────────
-- Deliberately no pin_hash. There is no reason for a hash to cross
-- the wire, and a leaked bcrypt hash of a 4-digit PIN is a few
-- seconds of brute force.

create or replace view staff_directory as
  select id, store_id, full_name, role, is_active, created_at,
         auth_user_id is not null as has_office_login
    from staff
   where store_id = app_store_id()
     and app_role() <> '';

grant select on staff_directory to authenticated;

-- ─── PIN login, hardened ──────────────────────────────────────────
-- The original verify_staff_pin(p_store_id, p_pin) takes the store as
-- an ARGUMENT and is SECURITY DEFINER with no role check, so anyone
-- who could call it could probe PINs against any shop in the
-- database. This one derives the store from the caller's token and
-- refuses an unconnected session.
--
-- Note what this does NOT solve: a 4-digit PIN is 10 000 guesses. The
-- real protection is that the caller must already hold a till device
-- session to get this far. Add rate limiting before this system has
-- more than one shop in it.

create or replace function verify_pin(p_pin text)
returns table (id uuid, full_name text, role staff_role)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  sid uuid := app_store_id();
begin
  if sid is null or app_role() = '' then
    raise exception 'This device is not connected to a store'
      using errcode = '42501';
  end if;

  return query
    select s.id, s.full_name, s.role
      from staff s
     where s.store_id = sid
       and s.is_active
       and s.pin_hash = crypt(p_pin, s.pin_hash)
     limit 1;
end;
$$;

revoke all on function verify_pin(text) from public, anon;
grant execute on function verify_pin(text) to authenticated;

-- Close the older, store_id-taking version to everyone but the
-- service key. Nothing in the app calls it any more.
revoke all on function verify_staff_pin(uuid, text) from public, anon, authenticated;
