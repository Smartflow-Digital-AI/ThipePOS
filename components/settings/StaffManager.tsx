'use client';

// Add, rename, re-role and deactivate staff — by the admin, not a
// developer.
//
// Staff used to be a compiled array, which meant every PIN shipped in
// the public JavaScript bundle and hiring a cashier needed a redeploy.
// PINs now go straight to a SECURITY DEFINER function that hashes
// them; nothing secret comes back.
//
// Nobody is ever deleted. Sales, shifts and overrides reference staff,
// and a shop that cannot say who rang up a sale last March has no
// audit trail. Deactivating keeps the history and removes their access
// — BOTH halves of it: the staff row's is_active stops their PIN at
// the till, and their Supabase Auth user is deleted so their email and
// password stop opening the back office. For a while only the first
// half happened, and "deactivated" people kept their laptop access.

import { useCallback, useEffect, useState } from 'react';
import { Users, Plus, Check, Loader2, AlertCircle, UserX, UserCheck, Pencil, KeyRound } from 'lucide-react';
import { fetchStaff, saveStaff, setStaffActive, createOfficeLogin, revokeOfficeLogin, type StaffRow } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/supabase/client';
import type { Role } from '@/lib/types';

const ROLES: { value: Role; label: string; note: string }[] = [
  { value: 'cashier',          label: 'Cashier',          note: 'Till only' },
  { value: 'manager',          label: 'Manager',          note: 'Till, reports, approves overrides' },
  { value: 'stock_controller', label: 'Stock controller', note: 'Deliveries and stock, no till' },
  { value: 'admin',            label: 'Admin',            note: 'Everything, including these settings' },
];

const roleLabel = (r: Role) => ROLES.find((x) => x.value === r)?.label ?? r;

interface Draft {
  id: string | null;
  full_name: string;
  role: Role;
  pin: string;
}

const EMPTY: Draft = { id: null, full_name: '', role: 'cashier', pin: '' };

export function StaffManager({ canEdit }: { canEdit: boolean }) {
  const [rows, setRows] = useState<StaffRow[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  // Giving someone an email + password for the back office.
  const [login, setLogin] = useState<{ row: StaffRow; email: string; password: string } | null>(null);

  const load = useCallback(async () => {
    const r = await fetchStaff();
    setRows(r ?? []);
  }, []);

  useEffect(() => {
    if (isSupabaseConfigured) void load();
    else setRows([]);
  }, [load]);

  const flash = (m: string) => {
    setNote(m);
    setTimeout(() => setNote(''), 2500);
  };

  const submit = async () => {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    const r = await saveStaff({
      id: draft.id,
      full_name: draft.full_name,
      role: draft.role,
      pin: draft.pin.trim(),
    });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setDraft(null);
    await load();
    flash(draft.id ? 'Saved' : 'Added');
  };

  const toggle = async (row: StaffRow) => {
    setError('');
    const deactivating = row.is_active;

    // Take the office login away FIRST, while the staff row still
    // says what it says. is_active stops a PIN at the till and nothing
    // in the back office reads it, so flipping the flag on its own
    // left the person's email and password working — cost prices,
    // reports, Settings, the lot. Deactivating has to mean access
    // gone, not access hidden.
    if (deactivating && row.has_office_login) {
      const revoked = await revokeOfficeLogin(row.id);
      if (!revoked.ok) {
        setError(`${row.full_name} is still active: ${revoked.error}`);
        return;
      }
    }

    const r = await setStaffActive(row.id, !row.is_active);
    if (!r.ok) {
      // The login is already gone at this point. Say both halves
      // rather than reporting a clean failure.
      setError(
        deactivating && row.has_office_login
          ? `${row.full_name}'s back-office login was removed, but they could not be deactivated: ${r.error}`
          : r.error
      );
      await load();
      return;
    }
    await load();
    flash(
      deactivating
        ? `${row.full_name} deactivated${row.has_office_login ? ' and their back-office login removed' : ''}`
        : `${row.full_name} reactivated${row.has_office_login ? '' : ' — give them a back-office login if they need one'}`
    );
  };

  const grantLogin = async () => {
    if (!login || busy) return;
    setBusy(true);
    setError('');
    const r = await createOfficeLogin(login.row.id, login.email, login.password);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setLogin(null);
    await load();
    flash(`${login.row.full_name} can now sign in to the back office`);
  };

  const OFFICE = ['admin', 'manager', 'stock_controller'];

  const pinValid = draft ? /^\d{4}$/.test(draft.pin.trim()) : false;
  const canSubmit =
    draft !== null &&
    draft.full_name.trim() !== '' &&
    // A new person must have a PIN; an existing one keeps theirs when
    // the box is left blank.
    (draft.id ? draft.pin.trim() === '' || pinValid : pinValid);

  return (
    <div className="card p-4 sm:p-5 mb-4">
      <div className="flex items-center justify-between mb-1">
        <div className="flex items-center gap-2.5">
          <Users size={17} className="text-dim" />
          <span className="font-medium">Staff</span>
        </div>
        {canEdit && isSupabaseConfigured && !draft && (
          <button className="btn-ghost text-sm" onClick={() => setDraft({ ...EMPTY })}>
            <Plus size={15} /> Add
          </button>
        )}
      </div>
      <p className="text-2xs text-dim mb-4">
        PINs are stored encrypted and never shown again. If someone forgets
        theirs, set a new one.
      </p>

      {!isSupabaseConfigured && (
        <div className="text-2xs text-dim">
          Demo mode — staff come from the sample data and cannot be changed.
        </div>
      )}

      {rows === null && (
        <div className="flex items-center gap-2 text-sm text-dim">
          <Loader2 size={14} className="animate-spin" /> Loading…
        </div>
      )}

      {/* ── the form ── */}
      {draft && (
        <div className="mb-4 p-3.5 rounded-lg bg-raised border border-line">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="sm:col-span-2">
              <span className="label">Full name</span>
              <input
                className="input w-full"
                autoFocus
                value={draft.full_name}
                disabled={busy}
                onChange={(e) => {
                  setDraft({ ...draft, full_name: e.target.value });
                  setError('');
                }}
              />
            </label>

            <label>
              <span className="label">Role</span>
              <select
                className="input w-full"
                value={draft.role}
                disabled={busy}
                onChange={(e) => setDraft({ ...draft, role: e.target.value as Role })}
              >
                {ROLES.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
              <span className="text-2xs text-dim mt-1 block">
                {ROLES.find((r) => r.value === draft.role)?.note}
              </span>
            </label>

            <label>
              <span className="label">
                {draft.id ? 'New PIN (blank to keep)' : '4-digit PIN'}
              </span>
              <input
                className="input w-full num tracking-[0.3em]"
                inputMode="numeric"
                maxLength={4}
                placeholder={draft.id ? '••••' : ''}
                value={draft.pin}
                disabled={busy}
                onChange={(e) => {
                  setDraft({ ...draft, pin: e.target.value.replace(/\D/g, '').slice(0, 4) });
                  setError('');
                }}
              />
              {draft.pin !== '' && !pinValid && (
                <span className="text-2xs text-bad mt-1 block">Exactly 4 digits</span>
              )}
            </label>
          </div>

          {error && (
            <div className="mt-3 flex items-start gap-2 px-3 py-2.5 rounded bg-bad-soft border border-bad/25 text-bad text-sm">
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="mt-3 flex gap-2">
            <button className="btn-primary" disabled={!canSubmit || busy} onClick={() => void submit()}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : null}
              {draft.id ? 'Save' : 'Add'}
            </button>
            <button className="btn-ghost" disabled={busy} onClick={() => { setDraft(null); setError(''); }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* ── the list ── */}
      {rows && rows.length > 0 && (
        <div className="space-y-1.5">
          {rows.map((r) => (
            <div
              key={r.id}
              className={`flex items-center justify-between gap-3 px-3.5 h-14 rounded-lg border ${
                r.is_active ? 'bg-raised border-line' : 'bg-panel border-line opacity-55'
              }`}
            >
              <div className="min-w-0">
                <div className="text-sm truncate">
                  {r.full_name}
                  {!r.is_active && <span className="text-2xs text-dim ml-2">inactive</span>}
                </div>
                <div className="text-2xs text-dim">
                  {roleLabel(r.role)}
                  {r.has_office_login && ' · office login'}
                </div>
              </div>

              {canEdit && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    className="btn-ghost text-2xs"
                    title="Edit"
                    onClick={() => {
                      setError('');
                      setDraft({ id: r.id, full_name: r.full_name, role: r.role, pin: '' });
                    }}
                  >
                    <Pencil size={14} />
                  </button>
                  {r.is_active && OFFICE.includes(r.role) && !r.has_office_login && (
                    <button
                      className="btn-ghost text-2xs"
                      title="Give a back-office login"
                      onClick={() => {
                        setError('');
                        setLogin({ row: r, email: '', password: '' });
                      }}
                    >
                      <KeyRound size={14} />
                    </button>
                  )}
                  <button
                    className="btn-ghost text-2xs"
                    title={r.is_active ? 'Deactivate' : 'Reactivate'}
                    onClick={() => void toggle(r)}
                  >
                    {r.is_active ? <UserX size={14} /> : <UserCheck size={14} />}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {rows && rows.length === 0 && isSupabaseConfigured && (
        <div className="text-sm text-dim">No staff yet.</div>
      )}

      {login && (
        <div className="mt-4 p-3.5 rounded-lg bg-raised border border-brand-line">
          <div className="text-sm font-medium mb-0.5">
            Back-office login for {login.row.full_name}
          </div>
          <p className="text-2xs text-dim mb-3">
            They sign in on a laptop with this email and password — not at the
            till. The till still uses their PIN.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label>
              <span className="label">Email</span>
              <input
                className="input w-full"
                type="email"
                autoFocus
                value={login.email}
                disabled={busy}
                onChange={(e) => { setLogin({ ...login, email: e.target.value }); setError(''); }}
              />
            </label>
            <label>
              <span className="label">Password (10+ characters)</span>
              <input
                className="input w-full"
                type="text"
                value={login.password}
                disabled={busy}
                onChange={(e) => { setLogin({ ...login, password: e.target.value }); setError(''); }}
              />
            </label>
          </div>
          <p className="text-2xs text-dim mt-2">
            Shown as plain text on purpose — write it down and hand it over now.
            It cannot be read back afterwards.
          </p>
          {error && (
            <div className="mt-3 flex items-start gap-2 px-3 py-2.5 rounded bg-bad-soft border border-bad/25 text-bad text-sm">
              <AlertCircle size={14} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <div className="mt-3 flex gap-2">
            <button
              className="btn-primary"
              disabled={busy || login.password.length < 10 || !login.email.includes('@')}
              onClick={() => void grantLogin()}
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : null}
              Create login
            </button>
            <button className="btn-ghost" disabled={busy} onClick={() => { setLogin(null); setError(''); }}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {note && (
        <div className="mt-3 flex items-center gap-1.5 text-sm text-ok">
          <Check size={15} /> {note}
        </div>
      )}

      {error && !draft && (
        <div className="mt-3 flex items-start gap-2 px-3 py-2.5 rounded bg-bad-soft border border-bad/25 text-bad text-sm">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
