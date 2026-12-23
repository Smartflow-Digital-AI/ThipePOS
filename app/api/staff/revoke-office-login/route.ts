// ═══════════════════════════════════════════════════════════════════
//  TAKE AWAY A STAFF MEMBER'S OFFICE LOGIN
//
//  The other half of office-login/route.ts, and the reason it had to
//  exist: deactivating someone in Settings flipped staff.is_active,
//  which verify_pin() honours at the till and NOTHING honoured in the
//  back office. Their email and password kept working, so a person who
//  had been "removed" could still open cost prices, reports and
//  Settings from a laptop. Hiding access is not removing it.
//
//  Deleting the Auth user is what actually removes it, and that needs
//  the service key, so it happens here. As with its sibling, the route
//  proves the caller is an admin for itself rather than believing the
//  request body.
//
//  Two refusals worth knowing about:
//
//   * an admin cannot revoke their OWN login. Doing so would end the
//     session mid-request and leave Settings unreachable by the only
//     person who could undo it.
//   * the last active admin cannot be stripped, for the same reason
//     set_staff_active() refuses to deactivate them: a shop with no
//     admin cannot be administered again.
// ═══════════════════════════════════════════════════════════════════

import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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
      'The server has no SUPABASE_SERVICE_ROLE_KEY, so it cannot remove logins.',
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

  const callerStore = meta.store_id as string | undefined;
  if (!callerStore) return bad('Your account has no store set.', 403);

  // ── what is being asked ─────────────────────────────────────────
  const body = (await req.json().catch(() => null)) as { staffId?: string } | null;
  const staffId = body?.staffId;
  if (!staffId) return bad('No staff member given.');

  const { data: row, error: rowErr } = await sb
    .from('staff')
    .select('id, store_id, full_name, role, is_active, auth_user_id')
    .eq('id', staffId)
    .maybeSingle();

  if (rowErr) return bad(rowErr.message, 500);
  if (!row) return bad('No such staff member.', 404);

  // Never across shops, whatever the body says.
  if (row.store_id !== callerStore) return bad('No such staff member here.', 403);

  if (!row.auth_user_id) {
    // Nothing to remove. Say so plainly rather than reporting success
    // for work that did not happen.
    return NextResponse.json({ ok: true, alreadyNone: true });
  }

  if (row.auth_user_id === me.user.id) {
    return bad(
      'You cannot remove your own back-office login. Ask another admin.',
      409
    );
  }

  // The same guard set_staff_active() applies: do not strip the last
  // admin who can still get in.
  if (row.role === 'admin') {
    const { count, error: cErr } = await sb
      .from('staff')
      .select('id', { count: 'exact', head: true })
      .eq('store_id', callerStore)
      .eq('role', 'admin')
      .eq('is_active', true)
      .not('auth_user_id', 'is', null)
      .neq('id', row.id);

    if (cErr) return bad(cErr.message, 500);
    if (!count) {
      return bad(
        'That is the last admin who can reach the back office. Give another admin a login first.',
        409
      );
    }
  }

  // ── remove it ───────────────────────────────────────────────────
  // Auth user first. If this fails we have changed nothing; if the
  // unlink below fails we are left with a staff row pointing at a user
  // that no longer exists, which reads as "no login" to the app and is
  // the safe direction to fail in.
  const { error: delErr } = await sb.auth.admin.deleteUser(row.auth_user_id);
  if (delErr) return bad(delErr.message, 500);

  const { error: linkErr } = await sb
    .from('staff')
    .update({ auth_user_id: null })
    .eq('id', row.id);

  if (linkErr) {
    return bad(
      `The login was removed but the staff record still points at it: ${linkErr.message}`,
      500
    );
  }

  return NextResponse.json({ ok: true, fullName: row.full_name });
}
