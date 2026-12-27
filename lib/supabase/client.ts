import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/** Where supabase-js keeps this browser's session. Exported so the
 *  till can tell "this machine was never connected" from "the token
 *  is there but could not be refreshed just now" — two situations
 *  that need very different screens. */
export const AUTH_STORAGE_KEY = 'beautypos-auth';

// The app runs perfectly well with no Supabase configured — it uses
// local state only. Wire the env vars up and sync starts working.

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(url && key && !url.includes('YOUR-PROJECT'));

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  if (!client) {
    client = createClient(url!, key!, {
      auth: {
        // The till is connected ONCE by hand and then expected to
        // keep working for months without anyone signing in again —
        // including through a night with no internet. Persist the
        // session and refresh it silently.
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: AUTH_STORAGE_KEY,
      },
    });
  }
  return client;
}
