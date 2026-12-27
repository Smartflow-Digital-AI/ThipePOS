'use client';

// ═══════════════════════════════════════════════════════════════════
//  WHO THIS BROWSER IS
//
//  One Supabase session per browser, and it is one of two things:
//
//    a TILL DEVICE  — the machine on the counter. Connected once, by
//                     an admin, when the till is set up. The cashier
//                     PIN sits on top of it and opens a shift; it is
//                     not a database identity.
//
//    an OFFICE USER — a named person on a laptop, with their own
//                     account, because a sign-in log where three
//                     people share one login tells you nothing.
//
//  Why a till is typed in by hand rather than read from an env var:
//  anything in NEXT_PUBLIC_* is compiled into the JavaScript bundle
//  and served to the public. A password there is not a password. The
//  refresh token that sign-in produces lives in this browser's
//  storage instead, and supabase-js keeps it alive.
//
//  store_id and pos_role come from app_metadata, which only the
//  service key can write. Never trust user_metadata for this: the
//  holder of the token can edit it and promote themselves.
// ═══════════════════════════════════════════════════════════════════

import { supabase, isSupabaseConfigured, AUTH_STORAGE_KEY } from './client';
import type { Role } from '@/lib/types';

export type PosRole = 'till' | 'cashier' | 'stock_controller' | 'manager' | 'admin';

export interface Claims {
  userId: string;
  email: string | null;
  storeId: string | null;
  posRole: PosRole | null;
  /** Which counter this machine IS. Only till accounts carry it.
   *  A shop with three tills cannot leave this to a button on the
   *  login screen: one mistaken tap and a cashier's takings land on
   *  another till's cash-up, and nobody notices until the counts
   *  disagree at close. The account the machine was connected with
   *  decides it, once, at setup. */
  tillId: string | null;
}

function readClaims(session: { access_token: string; user: { id: string; email?: string | null } } | null): Claims | null {
  if (!session) return null;
  let meta: Record<string, unknown> = {};
  try {
    const part = session.access_token.split('.')[1];
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    meta = (JSON.parse(json).app_metadata ?? {}) as Record<string, unknown>;
  } catch {
    // A token we cannot read is a token we do not trust.
    return null;
  }
  return {
    userId: session.user.id,
    email: session.user.email ?? null,
    storeId: (meta.store_id as string) ?? null,
    posRole: (meta.pos_role as PosRole) ?? null,
    tillId: (meta.till_id as string) ?? null,
  };
}

export async function currentClaims(): Promise<Claims | null> {
  const sb = supabase();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return readClaims(data.session as never);
}

/** True when this browser can write to the database at all. */
export async function isConnected(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  const c = await currentClaims();
  return Boolean(c?.storeId && c.posRole);
}

export interface SignInResult {
  ok: boolean;
  claims?: Claims;
  error?: string;
  /** The caller's own staff row, straight from the database.
   *  signInOffice already fetches this to check is_active, and the
   *  UI needs it: the office sign-in used to look the person up in
   *  the compiled seed array, so anyone created through Settings
   *  could authenticate and then be told no record existed. */
  identity?: { id: string; full_name: string; role: Role };
}

async function signIn(email: string, password: string): Promise<SignInResult> {
  const sb = supabase();
  if (!sb) return { ok: false, error: 'Supabase is not configured on this build' };

  const { data, error } = await sb.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) return { ok: false, error: error.message };

  const claims = readClaims(data.session as never);
  if (!claims?.storeId || !claims.posRole) {
    // Signed in, but the account was never given its shop and role.
    // Refuse rather than half-work: every policy keys off these, so
    // the session would be able to do nothing and say nothing useful.
    await sb.auth.signOut();
    return {
      ok: false,
      error: 'That account has no store or role set. An admin must set store_id and pos_role in app_metadata.',
    };
  }
  return { ok: true, claims };
}

/** Connect this machine as a till. Done once, by an admin, on the till. */
export async function connectTill(email: string, password: string): Promise<SignInResult> {
  const r = await signIn(email, password);
  if (!r.ok) return r;
  if (r.claims!.posRole !== 'till') {
    await supabase()!.auth.signOut();
    return { ok: false, error: 'That is not a till account. Use the till credentials for this machine.' };
  }
  return r;
}

/** A named person signing in to the back office. */
export async function signInOffice(email: string, password: string): Promise<SignInResult> {
  const r = await signIn(email, password);
  if (!r.ok) return r;
  const allowed: PosRole[] = ['manager', 'admin', 'stock_controller'];
  if (!allowed.includes(r.claims!.posRole!)) {
    await supabase()!.auth.signOut();
    return { ok: false, error: 'That account does not have back-office access' };
  }

  // Is this person still employed here?
  //
  // The role comes out of the JWT, which says nothing about
  // staff.is_active — so until this check existed, deactivating
  // somebody stopped their PIN at the till and left their laptop
  // access exactly as it was. Revoking now deletes the Auth user
  // outright (api/staff/revoke-office-login), so a deactivated person
  // should not reach this line at all; this is the belt to that
  // braces, and it also catches an Auth user who was never linked to
  // a staff record.
  const sb = supabase()!;
  const { data: status, error: statusErr } = await sb.rpc('my_staff_status');
  if (statusErr) {
    // Do not fail open. A session that cannot be checked is a session
    // that does not start.
    await sb.auth.signOut();
    return {
      ok: false,
      error: 'Could not confirm this account is still active. Try again, or ask an admin.',
    };
  }

  const row = Array.isArray(status) ? status[0] : status;
  if (!row) {
    await sb.auth.signOut();
    return { ok: false, error: 'This login is not linked to a staff record. An admin must set it up again.' };
  }
  if (!row.is_active) {
    await sb.auth.signOut();
    return { ok: false, error: 'This account is no longer active.' };
  }

  return { ...r, identity: { id: row.id, full_name: row.full_name, role: row.role } };
}

export async function signOutDevice(): Promise<void> {
  await supabase()?.auth.signOut();
}

/** Map the JWT role onto the app's own Role union. */
export function posRoleToRole(p: PosRole | null): Role | null {
  if (p === 'admin' || p === 'manager' || p === 'stock_controller' || p === 'cashier') return p;
  return null;
}

/** Has this browser ever been connected to a till?
 *
 *  getSession() can come back empty when a stored token simply could
 *  not be refreshed — a slow morning network is enough. Demanding the
 *  till's email and password at that point is wrong twice over: the
 *  cashier does not have them, and the device is in fact connected.
 *  This looks at what is on disk rather than what the network says. */
export function hasStoredSession(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    return Boolean(raw && raw.length > 20);
  } catch {
    // Private mode, or storage blocked. Cannot tell; assume not.
    return false;
  }
}
