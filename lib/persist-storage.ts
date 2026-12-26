import { createJSONStorage } from 'zustand/middleware';

/** Where the till's own copy of the shift lives.
 *
 *  Extracted from the store so the desktop build can substitute SQLite
 *  without forking store.ts — the till logic has to stay one file, or
 *  a bug fixed in one app survives in the other.
 *
 *  On the web this is exactly what it has always been: localStorage,
 *  in the browser profile. */
export const persistStorage = createJSONStorage(() => localStorage);
