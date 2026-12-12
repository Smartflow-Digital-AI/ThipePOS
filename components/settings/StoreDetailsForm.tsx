'use client';

// The shop's own details, editable by the admin.
//
// These four fields decide whether a slip is a valid tax invoice.
// They used to be a compiled constant, so the owner had to ask a
// developer to change her VAT number. Now she types it.

import { useEffect, useState } from 'react';
import { Store as StoreIcon, Check, Loader2, AlertCircle } from 'lucide-react';
import { usePos } from '@/lib/store';
import { saveStoreDetails, fetchStoreDetails, type StoreDetails } from '@/lib/supabase/admin';
import { isSupabaseConfigured } from '@/lib/supabase/client';

export function StoreDetailsForm({ canEdit }: { canEdit: boolean }) {
  const storeInfo = usePos((s) => s.storeInfo);
  const setStoreInfo = usePos((s) => s.setStoreInfo);

  const [draft, setDraft] = useState<StoreDetails>(storeInfo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  // Someone else may have changed these on another device.
  useEffect(() => setDraft(storeInfo), [storeInfo]);

  const dirty =
    draft.name !== storeInfo.name ||
    draft.address !== storeInfo.address ||
    draft.phone !== storeInfo.phone ||
    draft.vat_number !== storeInfo.vat_number;

  const set = <K extends keyof StoreDetails>(k: K, v: StoreDetails[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setError('');
    setSaved(false);
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    const r = await saveStoreDetails(draft);
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    // Re-read rather than trusting the draft: the database trims and
    // normalises, and the screen should show what was actually stored.
    setStoreInfo((await fetchStoreDetails()) ?? draft);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  const hasVat = draft.vat_number.trim() !== '';

  return (
    <div className="card p-4 sm:p-5 mb-4">
      <div className="flex items-center gap-2.5 mb-1">
        <StoreIcon size={17} className="text-dim" />
        <span className="font-medium">Shop details</span>
      </div>
      <p className="text-2xs text-dim mb-4">
        These print at the top of every receipt.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="sm:col-span-2">
          <span className="label">Shop name</span>
          <input
            className="input w-full"
            value={draft.name}
            disabled={!canEdit || busy}
            onChange={(e) => set('name', e.target.value)}
          />
        </label>

        <label className="sm:col-span-2">
          <span className="label">Trading address</span>
          <input
            className="input w-full"
            value={draft.address}
            placeholder="Shop 14, Maponya Mall, Soweto, 1804"
            disabled={!canEdit || busy}
            onChange={(e) => set('address', e.target.value)}
          />
        </label>

        <label>
          <span className="label">Phone</span>
          <input
            className="input w-full"
            value={draft.phone}
            placeholder="011 938 4400"
            disabled={!canEdit || busy}
            onChange={(e) => set('phone', e.target.value)}
          />
        </label>

        <label>
          <span className="label">VAT number</span>
          <input
            className="input w-full num"
            value={draft.vat_number}
            placeholder="Leave blank if not registered"
            inputMode="numeric"
            disabled={!canEdit || busy}
            onChange={(e) => set('vat_number', e.target.value.replace(/\s/g, ''))}
          />
        </label>
      </div>

      {/* The single most consequential thing on this screen, so it says
          so plainly rather than failing quietly at the counter. */}
      <div
        className={`mt-3 px-3 py-2.5 rounded text-2xs border ${
          hasVat
            ? 'bg-ok-soft border-ok/25 text-ok'
            : 'bg-warn-soft border-warn/25 text-warn'
        }`}
      >
        {hasVat ? (
          <>Receipts print as <strong>TAX INVOICE</strong>.</>
        ) : (
          <>
            No VAT number, so receipts print as <strong>SALES RECEIPT</strong> and
            say they are not a tax invoice. That is correct for a shop that is
            not VAT registered — fill it in only if you are.
          </>
        )}
      </div>

      {error && (
        <div className="mt-3 flex items-start gap-2 px-3 py-2.5 rounded bg-bad-soft border border-bad/25 text-bad text-sm">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!isSupabaseConfigured && (
        <div className="mt-3 text-2xs text-dim">
          Demo mode — there is no database to save to.
        </div>
      )}

      {canEdit && (
        <div className="mt-4 flex items-center gap-3">
          <button
            className="btn-primary"
            disabled={!dirty || busy || !isSupabaseConfigured}
            onClick={() => void save()}
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : null}
            {busy ? 'Saving…' : 'Save'}
          </button>
          {saved && (
            <span className="flex items-center gap-1.5 text-sm text-ok">
              <Check size={15} /> Saved — tills update within 5 minutes
            </span>
          )}
        </div>
      )}
    </div>
  );
}
