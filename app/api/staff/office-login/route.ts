// ═══════════════════════════════════════════════════════════════════
//  GIVE A STAFF MEMBER AN OFFICE LOGIN
//
//  Creating a Supabase Auth user needs the service key, which must
//  never reach a browser. So it happens here, on the server, and the
//  route proves for itself that the caller is an admin rather than
//  believing what the request body claims.
//
//  Three things this deliberately does NOT do:
//
//   * trust a store_id from the client. It reads the caller's own
//     claims. Otherwise an admin of one shop could mint a login for
//     another.
//   * put pos_role in user_metadata. The token holder can edit that
//     and promote themselves. It goes in app_metadata, which only the
//     service key can write.
//   * accept a role that cannot use the office at all.
// ═══════════════════════════════════════════════════════════════════

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const OFFICE_ROLES = ['admin', 'manager', 'stock_controller'] as const;
type OfficeRole = (typeof OFFICE_ROLES)[number];

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function admin() {
  if (!URL || !SERVICE_KEY) return null;
  return createClient(URL, SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function bad(message: string, status = 400) {
  return NextResponse.json({ ok: false, error: message }, { status });
}

export async function POST(req: Request) {
  const sb = admin();
  if (!sb) {
    return bad(
      'The server has no SUPABASE_SERVICE_ROLE_KEY, so it cannot create logins.',
      500
    );
  }

  // ── who is asking ───────────────────────────────────────────────
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return bad('Not signed in.', 401);

  const { data: me, error: meErr } = await sb.auth.getUser(token);
  if (meErr || !me?.user) return bad('Not signed in.', 401);

  const meta = (me.user.app_metadata ?? {}) as Record<string, unknown>;
  if (meta.pos_role !== 'admin') return bad('Only an admin can do this.', 403);

  const storeId = meta.store_id as string | undefined;
  if (!storeId) return bad('Your account is not attached to a shop.', 403);

  // ── what they are asking for ────────────────────────────────────
  let body: { staffId?: string; email?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return bad('Bad request.');
  }

  const staffId = (body.staffId ?? '').trim();
  const email = (body.email ?? '').trim().toLowerCase();
  const password = body.password ?? '';

  if (!staffId) return bad('Which staff member?');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad('That is not an email address.');
  if (password.length < 10) {
    return bad('Use at least 10 characters — this account can see cost prices and takings.');
  }

  // The staff row must belong to the caller's shop, and must hold a
  // role that has any business in the office.
  const { data: staff, error: staffErr } = await sb
    .from('staff')
    .select('id, store_id, full_name, role, auth_user_id')
    .eq('id', staffId)
    .maybeSingle();

  if (staffErr || !staff) return bad('No such staff member.', 404);
  if (staff.store_id !== storeId) return bad('That staff member is not in your shop.', 403);
  if (!OFFICE_ROLES.includes(staff.role as OfficeRole)) {
    return bad(
      `A ${String(staff.role).replace('_', ' ')} does not use the back office. Change their role first.`
    );
  }
  if (staff.auth_user_id) {
    return bad(`${staff.full_name} already has an office login.`);
  }

  // ── create it ───────────────────────────────────────────────────
  const { data: created, error: createErr } = await sb.auth.admin.createUser({
    email,
    password,
    email_confirm: true, // a shop has no time for a confirmation link
    app_metadata: { store_id: storeId, pos_role: staff.role },
  });

  if (createErr || !created?.user) {
    const m = createErr?.message ?? 'Could not create the login.';
    return bad(
      m.toLowerCase().includes('already registered')
        ? 'That email address already has an account.'
        : m
    );
  }

  const { error: linkErr } = await sb
    .from('staff')
    .update({ auth_user_id: created.user.id })
    .eq('id', staffId);

  if (linkErr) {
    // Leaving an orphan auth user would block the email forever and
    // give no way to retry, so undo it.
    await sb.auth.admin.deleteUser(created.user.id);
    return bad('Could not link the login to the staff record. Nothing was changed.');
  }

  return NextResponse.json({ ok: true, email });
}
