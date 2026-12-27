'use client';

// ═══════════════════════════════════════════════════════════════════
//  WHAT THE OWNER CAN CHANGE HERSELF
//
//  Shop details and staff used to be compiled TypeScript constants.
//  That meant two things, both bad: changing the VAT number or adding
//  a cashier needed a developer and a redeploy, and every PIN shipped
//  inside the public JavaScript bundle.
//
//  Both now live in Postgres. Every write goes through a SECURITY
//  DEFINER function that checks the caller is an admin of that store
//  (see supabase/migrations/0005_admin_settings.sql) — the browser
//  only has the anon key, and the role in it cannot be forged because
//  it comes from app_metadata, which only the service key can write.
//
//  PINs never travel in either direction. They go in as plain text on
//  a save and are hashed server-side; they come back never.
// ═══════════════════════════════════════════════════════════════════

import { supabase, isSupabaseConfigured } from './client';
import type { Role } from '@/lib/types';

export interface StoreDetails {
  name: string;
  address: string;
  phone: string;
  vat_number: string;
}

export interface StaffRow {
  id: string;
  full_name: string;
  role: Role;
  is_active: boolean;
  has_office_login: boolean;
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** Postgres speaks in codes and sentences; a shop floor needs the sentence. */
function readable(e: { message?: string; code?: string } | null): string {
  const m = e?.message ?? 'Something went wrong';
  if (m.includes('Only an admin')) return 'Only an admin can change this.';
  if (m.includes('already uses that PIN')) return 'Another staff member already uses that PIN.';
  if (m.includes('last active admin')) return 'That is the last admin — make someone else an admin first.';
  if (m.includes('4 digits')) return 'A PIN must be exactly 4 digits.';
  if (m.includes('10 digits starting with 4')) return 'A VAT number is 10 digits and starts with 4.';
  if (m.includes('needs a name')) return 'Enter a name.';
  if (m.includes('not connected')) return 'This device is not connected to the shop.';
  return m;
}

// ─── shop details ─────────────────────────────────────────────────

export async function fetchStoreDetails(): Promise<StoreDetails | null> {
  const sb = supabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from('stores')
    .select('name,address,phone,vat_number')
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  return {
    name: data.name ?? '',
    address: data.address ?? '',
    phone: data.phone ?? '',
    vat_number: data.vat_number ?? '',
  };
}

export async function saveStoreDetails(d: StoreDetails): Promise<Result<StoreDetails>> {
  const sb = supabase();
  if (!sb) return { ok: false, error: 'No database configured.' };
  const { error } = await sb.rpc('save_store_details', {
    p_name: d.name,
    p_address: d.address,
    p_phone: d.phone,
    p_vat_number: d.vat_number,
  });
  if (error) return { ok: false, error: readable(error) };
  return { ok: true, data: d };
}

// ─── staff ────────────────────────────────────────────────────────

export async function fetchStaff(): Promise<StaffRow[] | null> {
  const sb = supabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from('staff_directory')
    .select('id,full_name,role,is_active,has_office_login')
    .order('is_active', { ascending: false })
    .order('full_name');
  if (error || !data) return null;
  return data as StaffRow[];
}

export async function saveStaff(input: {
  id?: string | null;
  full_name: string;
  role: Role;
  /** Blank leaves an existing PIN alone. Required when creating. */
  pin?: string;
}): Promise<Result<string>> {
  const sb = supabase();
  if (!sb) return { ok: false, error: 'No database configured.' };
  const { data, error } = await sb.rpc('save_staff', {
    p_id: input.id ?? null,
    p_full_name: input.full_name,
    p_role: input.role,
    p_pin: input.pin ?? null,
  });
  if (error) return { ok: false, error: readable(error) };
  return { ok: true, data: data as string };
}

export async function setStaffActive(id: string, active: boolean): Promise<Result<true>> {
  const sb = supabase();
  if (!sb) return { ok: false, error: 'No database configured.' };
  const { error } = await sb.rpc('set_staff_active', { p_id: id, p_active: active });
  if (error) return { ok: false, error: readable(error) };
  return { ok: true, data: true };
}

// ─── PIN login ────────────────────────────────────────────────────

export interface PinIdentity {
  id: string;
  full_name: string;
  role: Role;
}

/**
 * Check a PIN against the database.
 *
 * Returns null when it does not match, and `undefined` when there is
 * no database to ask — the caller must tell those apart, because
 * "wrong PIN" and "offline" need different handling at a till.
 */
/** Why a PIN did not get someone in.
 *
 *  These used to collapse into one "no": the pad said "PIN not
 *  recognised" whether the PIN was wrong or the till had no store
 *  claim on its session. A cashier then retypes a correct PIN over
 *  and over on a morning when the real problem is the device. */
export type PinCheck =
  | { ok: true; identity: PinIdentity }
  | { ok: false; reason: 'wrong_pin' }
  | { ok: false; reason: 'not_connected' }
  | { ok: false; reason: 'unreachable' };

export async function verifyPinDetailed(pin: string): Promise<PinCheck> {
  if (!isSupabaseConfigured) return { ok: false, reason: 'unreachable' };
  const sb = supabase();
  if (!sb) return { ok: false, reason: 'unreachable' };

  const { data, error } = await sb.rpc('verify_pin', { p_pin: pin });
  if (error) {
    // verify_pin raises 42501 'This device is not connected to a store'
    // when the session carries no store claim. Anything else is the
    // network or the database, and is not the cashier's fault either.
    const notConnected =
      error.code === '42501' || /not connected to a store/i.test(error.message ?? '');
    return { ok: false, reason: notConnected ? 'not_connected' : 'unreachable' };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return { ok: false, reason: 'wrong_pin' };
  return { ok: true, identity: { id: row.id, full_name: row.full_name, role: row.role as Role } };
}

/** The original shape, for callers that only need yes/no/cannot-tell:
 *  identity, null for a wrong PIN, undefined when the check could not
 *  be made at all. */
export async function verifyPin(pin: string): Promise<PinIdentity | null | undefined> {
  const r = await verifyPinDetailed(pin);
  if (r.ok) return r.identity;
  return r.reason === 'wrong_pin' ? null : undefined;
}

// ─── office logins ────────────────────────────────────────────────
// Creating a Supabase Auth user needs the service key, which cannot
// live in a browser. This posts to our own server route, which proves
// the caller is an admin for itself rather than trusting the body.

export async function createOfficeLogin(
  staffId: string,
  email: string,
  password: string
): Promise<Result<true>> {
  const sb = supabase();
  if (!sb) return { ok: false, error: 'No database configured.' };

  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: 'Sign in again and retry.' };

  try {
    const res = await fetch('/api/staff/office-login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ staffId, email, password }),
    });
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (!res.ok) return { ok: false, error: body?.error ?? `Server said ${res.status}` };
    return { ok: true, data: true };
  } catch {
    return { ok: false, error: 'Could not reach the server.' };
  }
}

/** Take a staff member's office login away for good.
 *
 *  Deactivating alone never did this: is_active stops a PIN at the
 *  till and nothing in the back office reads it, so the person kept
 *  their laptop access until the Auth user was deleted by hand. This
 *  is that deletion, behind the same admin check. */
export async function revokeOfficeLogin(staffId: string): Promise<Result<true>> {
  const sb = supabase();
  if (!sb) return { ok: false, error: 'No database configured.' };

  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, error: 'Sign in again and retry.' };

  try {
    const res = await fetch('/api/staff/revoke-office-login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ staffId }),
    });
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    if (!res.ok) return { ok: false, error: body?.error ?? `Server said ${res.status}` };
    return { ok: true, data: true };
  } catch {
    return { ok: false, error: 'Could not reach the server.' };
  }
}
