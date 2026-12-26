// ═══════════════════════════════════════════════════════════════════
//  ESC/POS for Node — the print bridge's entry point.
//
//  The rendering lives in escpos-core.mjs, which has no filesystem and
//  no Buffer so the desktop till can import the very same code. This
//  file adds the two things only Node can do:
//
//    1. find receipt-policy.json on disk
//    2. hand callers a Buffer, which is what the serial port wants
//
//  The public surface is unchanged, so print-bridge.mjs and the parity
//  test carry on importing this file exactly as before.
// ═══════════════════════════════════════════════════════════════════

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  setPolicy,
  renderReceipt as renderReceiptCore,
  renderTest as renderTestCore,
} from './escpos-core.mjs';

export {
  POLICY,
  setPolicy,
  money,
  COLUMNS_80MM,
  COLUMNS_58MM,
} from './escpos-core.mjs';

function loadPolicy() {
  // Beside the bridge first, then the app's lib/ next door.
  //
  // The bridge folder gets copied around on USB sticks and dropped
  // straight onto C:\ — at which point '../lib' is the root of the
  // drive, the policy silently falls back to the built-in wording,
  // and the paper slip starts disagreeing with the on-screen receipt
  // about the return window. Keeping a copy inside the folder makes
  // it portable.
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const candidate of [
    path.join(here, 'receipt-policy.json'),
    path.join(here, '..', 'lib', 'receipt-policy.json'),
  ]) {
    try {
      return JSON.parse(fs.readFileSync(candidate, 'utf8'));
    } catch {
      /* try the next one */
    }
  }
  // Must still print. Falling back beats refusing to sell.
  return null;
}

setPolicy(loadPolicy());

// Buffer rather than Uint8Array: print-bridge.mjs writes this straight
// to the serial port, and the parity test reads it as latin1 text.
export const renderReceipt = (r, columns) => Buffer.from(renderReceiptCore(r, columns));
export const renderTest = (...args) => Buffer.from(renderTestCore(...args));
