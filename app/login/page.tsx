'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Delete, Sparkles, Building2 } from 'lucide-react';
import { usePos } from '@/lib/store';
import { isSupabaseConfigured } from '@/lib/supabase/client';
import { currentClaims } from '@/lib/supabase/auth';
import { ConnectTill } from '@/components/pos/ConnectTill';
import { hasStoredSession } from '@/lib/supabase/auth';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { TILLS, STORE, STAFF } from '@/lib/data/seed';
import { TILL_ROLES } from '@/lib/types';

// A cashier signs in dozens of times a day, often with wet or gloved
// hands. Big targets, no keyboard, no email field.
//
// This pad opens a TILL SESSION and nothing else. Even the owner's PIN
// here gets till permissions only — reports and cost prices live behind
// the office login, on a laptop, away from the counter. A PIN typed in
// front of a queue must never be worth more than one shift's sales.

export default function LoginPage() {
  const storeName = usePos((s) => s.storeInfo.name);
  const router = useRouter();
  const tillLogin = usePos((s) => s.tillLogin);
  const setTill = usePos((s) => s.setTill);
  const tillId = usePos((s) => s.tillId);

  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const settled = useRef(false);

  // null = still checking. Avoids flashing the connect screen at a
  // till that is already connected.
  // null = still checking. 'unverified' = this machine HAS a stored
  // session but we could not confirm it just now, which is a retry,
  // never a demand for the till's password.
  const [connected, setConnected] = useState<boolean | null | 'unverified'>(
    isSupabaseConfigured ? null : true
  );
  const [recheck, setRecheck] = useState(0);
  // When the till account names its own till, this machine is that
  // till and the picker goes away. Only an unclaimed setup (no
  // database, or a till account without till_id) still chooses.
  const [claimedTill, setClaimedTill] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let alive = true;

    const look = async () => {
      let c = await currentClaims();
      // A token that has sat unused for days needs renewing, and that
      // call can lose a race with a slow shop connection. One quiet
      // retry costs a second and saves a cashier being shown a
      // credentials screen on a till that is perfectly well connected.
      if (!c?.storeId && hasStoredSession()) {
        await new Promise((r) => setTimeout(r, 1200));
        if (!alive) return;
        c = await currentClaims();
      }
      if (!alive) return;

      if (c?.storeId && c.posRole) {
        setConnected(true);
        if (c.tillId) {
          setClaimedTill(c.tillId);
          // Correct a browser that was pointed at the wrong till
          // before the account started naming one.
          if (usePos.getState().tillId !== c.tillId) setTill(c.tillId);
        }
        return;
      }

      // Never connected here → the admin really does have to connect
      // it. Connected before but unconfirmed now → say so and offer a
      // retry; do not ask a cashier for a password they do not have.
      setConnected(hasStoredSession() ? 'unverified' : false);
    };

    void look();
    return () => {
      alive = false;
    };
  }, [setTill, recheck]);

  const press = useCallback((d: string) => {
    setError('');
    setPin((p) => (p.length < 4 ? p + d : p));
  }, []);

  useEffect(() => {
    if (pin.length !== 4 || settled.current) return;
    settled.current = true;
    let alive = true;

    void (async () => {
      const res = await tillLogin(pin);
      if (!alive) return;
      if (res.ok) {
        router.push('/till');
        return;
      }

      // A till that cannot check a PIN is not a cashier's problem,
      // and must not be reported as one.
      if (res.reason !== 'wrong_pin') {
        setError(
          res.reason === 'not_connected'
            ? 'This till is not connected to the shop. Refresh the page — if it asks again, an admin must reconnect it.'
            : 'Cannot reach the shop right now. Refresh and try again.'
        );
        setTimeout(() => {
          if (!alive) return;
          setPin('');
          settled.current = false;
        }, 2600);
        return;
      }
      // With a database, the PIN is checked server-side and the app
      // is told nothing beyond yes or no — so it cannot say "that is
      // a stock controller's PIN" any more, and should not: that
      // sentence confirms a guessed PIN is real. The nicer message
      // survives only in the no-database demo.
      const known = isSupabaseConfigured
        ? undefined
        : STAFF.find((s) => s.pin === pin && s.is_active);

      setError(
        known && !TILL_ROLES.includes(known.role)
          ? 'Stock controllers sign in to the back office, not the till'
          : 'PIN not recognised'
      );
      setTimeout(() => {
        if (!alive) return;
        setPin('');
        settled.current = false;
      }, known ? 1600 : 500);
    })();

    return () => {
      alive = false;
    };
  }, [pin, tillLogin, router]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) press(e.key);
      if (e.key === 'Backspace') setPin((p) => p.slice(0, -1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [press]);

  if (connected === null) return null;

  if (connected === 'unverified') {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center p-6 text-center">
        <div className="card p-6 max-w-sm flex flex-col gap-3">
          <h1 className="font-semibold">Reconnecting this till…</h1>
          <p className="text-sm text-dim">
            This machine is set up, but the shop could not be reached just now.
            Selling still works — sales are saved here and sent when the
            connection is back.
          </p>
          <button className="btn-primary" onClick={() => { setConnected(null); setRecheck((n) => n + 1); }}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!connected) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center p-4 sm:p-6">
        <div className="absolute top-4 right-4">
          <ThemeToggle />
        </div>
        <ConnectTill onConnected={() => setConnected(true)} />
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="absolute top-4 right-4">
        <ThemeToggle />
      </div>

      <div className="w-full max-w-[340px]">
        <div className="text-center mb-7">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-brand mb-4">
            <Sparkles size={22} className="text-brand-fg" />
          </div>
          <h1 className="text-lg font-semibold tracking-tight">{storeName}</h1>
          <p className="text-sm text-dim mt-1">Enter your PIN to open the till</p>
        </div>

        {claimedTill ? (
          <div className="mb-7 h-11 rounded-lg border border-brand-line bg-brand-soft text-brand
                          flex items-center justify-center text-sm font-medium">
            {TILLS.find((t) => t.id === claimedTill)?.name ?? 'This till'}
          </div>
        ) : (
          <div className="flex gap-2 mb-7">
            {TILLS.map((t) => (
              <button
                key={t.id}
                onClick={() => setTill(t.id)}
                className={`flex-1 h-11 rounded-lg text-sm font-medium border transition-colors ${
                  tillId === t.id
                    ? 'bg-brand-soft border-brand-line text-brand'
                    : 'bg-panel border-line text-dim hover:text-ink'
                }`}
              >
                {t.name}
              </button>
            ))}
          </div>
        )}

        <div className="flex justify-center gap-3 mb-2" aria-hidden>
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className={`w-3.5 h-3.5 rounded-full border-2 transition-all ${
                error
                  ? 'border-bad bg-bad'
                  : i < pin.length
                    ? 'border-brand bg-brand scale-110'
                    : 'border-line'
              }`}
            />
          ))}
        </div>
        <div className="h-5 text-center text-2xs text-bad mb-5" role="status">
          {error}
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <Key key={d} onClick={() => press(d)}>{d}</Key>
          ))}
          <div />
          <Key onClick={() => press('0')}>0</Key>
          <Key onClick={() => setPin((p) => p.slice(0, -1))} muted>
            <Delete size={20} />
          </Key>
        </div>

        <Link
          href="/office/login"
          className="mt-7 flex items-center justify-center gap-2 text-sm text-dim hover:text-ink transition-colors"
        >
          <Building2 size={15} />
          Back office sign-in
        </Link>

        {/* Demo PINs, and ONLY on a build with no database behind it.
            On a deployed URL with a live Supabase project this was
            publishing the admin PIN to the internet — 9999 opens
            override approval on every till. It is a demo aid, so it
            appears only when there is nothing real to protect. */}
        {process.env.NODE_ENV !== 'production' && !isSupabaseConfigured && (
        <div className="mt-5 card p-3">
          <div className="text-2xs uppercase tracking-wider text-faint mb-2">Demo till PINs</div>
          <div className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-2xs text-dim">
            <span>Thandeka · Cashier</span><span className="num text-ink">1234</span>
            <span>Sipho · Cashier</span><span className="num text-ink">4321</span>
            <span>Kagiso · Manager</span><span className="num text-ink">5555</span>
            <span>Karabo · Admin</span><span className="num text-ink">9999</span>
          </div>
          <div className="text-2xs text-faint mt-2 pt-2 border-t border-lineSoft">
            5555 and 9999 also approve overrides at the till.
          </div>
        </div>
        )}
      </div>
    </div>
  );
}

function Key({
  children, onClick, muted,
}: {
  children: React.ReactNode; onClick: () => void; muted?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`h-14 sm:h-16 rounded-lg text-xl font-medium num transition-all active:scale-95
        flex items-center justify-center ${
          muted
            ? 'text-dim hover:text-ink bg-transparent'
            : 'bg-panel hover:bg-raised border border-line shadow-card'
        }`}
    >
      {children}
    </button>
  );
}
