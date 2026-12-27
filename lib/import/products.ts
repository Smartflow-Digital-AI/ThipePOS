// ═══════════════════════════════════════════════════════════════════
//  BULK PRODUCT IMPORT — parsing and checking, with no database in it
//
//  Typing 200 products by hand is a day's work and a hundred chances
//  to fat-finger a price. This reads the shop's own spreadsheet
//  instead.
//
//  Everything here is pure: a sheet in, rows and complaints out. The
//  writing is done by saveProduct(), the same path the Add Product
//  form uses — so categories and brands are created the same way,
//  blank barcodes become NULL the same way, and opening stock lands
//  as a ledger movement the same way. An importer with its own
//  INSERT would drift from the form within a month.
// ═══════════════════════════════════════════════════════════════════

import type { ProductDraft } from '@/lib/supabase/catalogue';

/** What the template's columns are called, lowercased for matching. */
const COLUMNS = {
  name: ['name', 'product', 'product name'],
  variant: ['variant', 'size', 'shade', 'colour', 'color'],
  sku: ['sku', 'code', 'item code'],
  barcode: ['barcode', 'ean', 'upc'],
  category: ['category'],
  brand: ['brand'],
  cost: ['cost', 'cost price', 'cost_price', 'buy price'],
  sell: ['sell', 'sell price', 'sell_price', 'price', 'retail', 'retail price'],
  stock: ['opening stock', 'stock', 'qty', 'quantity', 'on hand'],
  reorder: ['alert below', 'reorder', 'reorder level', 'min', 'minimum'],
} as const;

type Field = keyof typeof COLUMNS;

export interface ImportIssue {
  /** 1-based row number AS THE SHOP SEES IT in Excel, header included. */
  row: number;
  field?: Field | 'row';
  message: string;
}

export interface ImportRow {
  row: number;
  draft: ProductDraft;
  /** Something odd that is not fatal — shown in the preview. */
  warnings: string[];
}

export interface ParsedImport {
  rows: ImportRow[];
  errors: ImportIssue[];
  /** Header names we did not recognise, so the shop can see what was ignored. */
  ignoredColumns: string[];
  /** Template sample rows left in the file. Skipped, and said so. */
  examplesSkipped: number;
  /** Already on the shelf. Skipped rather than refused, so a file can
   *  be imported again after a partial run without being edited. */
  alreadyOnShelf: { row: number; name: string; reason: string }[];
  /** Already here AND the sheet carries something different. Written
   *  only if the person asks for updates. */
  updates: ImportUpdate[];
}

export interface FieldChange {
  field: 'cost_price' | 'sell_price' | 'reorder_level' | 'barcode' | 'category' | 'brand' | 'variant';
  from: string | number | null;
  to: string | number;
}

export interface ImportUpdate {
  row: number;
  id: string;
  name: string;
  /** The existing product with the sheet's values merged over it. A
   *  blank cell never erases what is already there — the shop filling
   *  in cost prices must not wipe the barcodes it entered last week. */
  draft: ProductDraft;
  changes: FieldChange[];
}

/** The marker the template puts in its two sample rows. Left in the
 *  file, they would import as two nonsense products — so they are
 *  skipped rather than trusted to be deleted. */
const EXAMPLE_MARKER = 'example — delete this row';

/** Money arrives as rands and is stored as whole cents.
 *
 *  Math.round is not decoration: 12.99 * 100 is 1298.9999999999998 in
 *  IEEE 754, and |0 would store R12.98. One cent per product, on every
 *  product, forever. */
export function randsToCents(v: string | number): number | null {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    return Math.round(v * 100);
  }
  const cleaned = String(v)
    .replace(/[Rr\s\u00a0]/g, '')      // R 129,00 and non-breaking spaces
    .replace(/,(\d{1,2})$/, '.$1')      // 129,00 → 129.00 (SA decimal comma)
    .replace(/,/g, '');                 // 1,299.00 → 1299.00 (thousands)
  if (cleaned === '') return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

/** Barcodes are digit strings, never numbers.
 *
 *  Excel turns 6001234567890 into 6.00123e+12 and eats the leading
 *  zero off 0601234567890. Both make the product unscannable, which
 *  is the one thing a barcode has to do. */
export function readBarcode(v: string | number): { value: string; warning?: string } {
  if (v === null || v === undefined) return { value: '' };
  const raw = String(v).trim();
  if (raw === '') return { value: '' };

  if (/e\+/i.test(raw)) {
    return {
      value: '',
      warning:
        'Excel stored this barcode as a number and lost digits. Format the barcode column as Text and enter it again.',
    };
  }
  if (!/^\d+$/.test(raw)) {
    return { value: raw, warning: 'Barcode has characters that are not digits.' };
  }
  if (raw.length < 8 || raw.length > 14) {
    return { value: raw, warning: `Barcode is ${raw.length} digits — most are 8 to 14.` };
  }
  return { value: raw };
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Match the sheet's header row onto our fields. */
function mapHeaders(header: string[]): { map: Partial<Record<Field, number>>; ignored: string[] } {
  const map: Partial<Record<Field, number>> = {};
  const ignored: string[] = [];

  header.forEach((raw, i) => {
    const h = norm(raw);
    if (!h) return;
    const field = (Object.keys(COLUMNS) as Field[]).find((f) =>
      (COLUMNS[f] as readonly string[]).includes(h)
    );
    if (field === undefined) ignored.push(raw.trim());
    else if (map[field] === undefined) map[field] = i;
  });

  return { map, ignored };
}

/**
 * Turn a sheet into drafts.
 *
 * `cells[0]` is the header row. Everything is checked before anything
 * is written, because half an import is worse than none: the shop
 * cannot tell which half landed.
 */
/** What an import needs to know about a product that is already here. */
export interface ExistingProduct {
  id?: string;
  sku: string;
  barcode: string | null;
  name: string;
  variant?: string;
  category?: string;
  brand?: string;
  cost_price?: number;
  sell_price?: number;
  reorder_level?: number;
}

export function parseProductSheet(
  cells: (string | number)[][],
  existing: ExistingProduct[] = []
): ParsedImport {
  const errors: ImportIssue[] = [];
  const rows: ImportRow[] = [];
  const alreadyOnShelf: ParsedImport['alreadyOnShelf'] = [];
  const updates: ImportUpdate[] = [];
  let examplesSkipped = 0;

  const nonEmpty = cells.filter((r) => r.some((c) => String(c ?? '').trim() !== ''));
  if (nonEmpty.length === 0) {
    return {
      rows: [],
      errors: [{ row: 1, field: 'row', message: 'The sheet is empty.' }],
      ignoredColumns: [],
      examplesSkipped: 0,
      alreadyOnShelf: [],
      updates: [],
    };
  }

  const { map, ignored } = mapHeaders((nonEmpty[0] ?? []).map((c) => String(c ?? '')));

  for (const need of ['name', 'sell'] as Field[]) {
    if (map[need] === undefined) {
      errors.push({
        row: 1,
        field: need,
        message: `No "${need === 'sell' ? 'Sell price' : 'Name'}" column found. Use the template's headings.`,
      });
    }
  }
  if (errors.length) {
    return {
      rows: [], errors, ignoredColumns: ignored,
      examplesSkipped: 0, alreadyOnShelf: [], updates: [],
    };
  }

  const get = (r: (string | number)[], f: Field): string => {
    const i = map[f];
    if (i === undefined) return '';
    return String(r[i] ?? '').trim();
  };

  // Collisions WITHIN the sheet as well as against the shelf: a file
  // listing the same SKU twice would otherwise create two products
  // and the second scan would be ambiguous forever.
  const seenSku = new Map<string, number>();
  const seenBarcode = new Map<string, number>();
  const bySku = new Map<string, ExistingProduct>();
  const byBarcode = new Map<string, ExistingProduct>();
  const byName = new Map<string, ExistingProduct>();
  for (const p of existing) {
    const k = p.sku.trim().toLowerCase();
    if (k) bySku.set(k, p);
    const b = (p.barcode ?? '').trim();
    if (b) byBarcode.set(b, p);
    const n = `${p.name} ${p.variant ?? ''}`.trim().toLowerCase();
    if (n) byName.set(n, p);
  }

  nonEmpty.slice(1).forEach((r, i) => {
    const row = i + 2; // header is row 1, as Excel numbers it
    const warnings: string[] = [];

    const name = get(r, 'name');
    if (!name) {
      errors.push({ row, field: 'name', message: 'No product name.' });
      return;
    }
    if (name.toLowerCase().startsWith(EXAMPLE_MARKER)) {
      examplesSkipped++;
      return;
    }

    const sell = randsToCents(get(r, 'sell'));
    if (sell === null) {
      errors.push({ row, field: 'sell', message: `"${name}" has no selling price.` });
      return;
    }
    if (sell <= 0) {
      errors.push({ row, field: 'sell', message: `"${name}" sells for ${get(r, 'sell')}.` });
      return;
    }

    const costRaw = get(r, 'cost');
    const cost = costRaw === '' ? 0 : randsToCents(costRaw);
    if (cost === null) {
      errors.push({ row, field: 'cost', message: `"${name}" has a cost price that is not a number.` });
      return;
    }
    if (cost > sell) {
      errors.push({
        row,
        field: 'cost',
        message: `"${name}" costs more than it sells for. It would lose money on every scan.`,
      });
      return;
    }
    if (costRaw === '') warnings.push('No cost price — margin and the discount floor cannot be worked out.');

    const bc = readBarcode(get(r, 'barcode'));
    if (bc.warning) warnings.push(bc.warning);

    const sku = get(r, 'sku');
    if (sku) {
      const key = sku.toLowerCase();
      if (seenSku.has(key)) {
        errors.push({ row, field: 'sku', message: `SKU "${sku}" is also on row ${seenSku.get(key)}.` });
        return;
      }
      seenSku.set(key, row);
    }
    if (bc.value) {
      if (seenBarcode.has(bc.value)) {
        errors.push({
          row,
          field: 'barcode',
          message: `Barcode ${bc.value} is also on row ${seenBarcode.get(bc.value)}.`,
        });
        return;
      }
      seenBarcode.set(bc.value, row);
    }

    const num = (f: Field) => {
      const v = get(r, f);
      if (v === '') return 0;
      const n = Number(v.replace(/[\s\u00a0]/g, ''));
      return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
    };

    // ── is this product already here? ────────────────────────────
    // SKU, then barcode, then what it is called. Matching once and
    // reusing the answer is what lets the same file be imported again
    // after a part-finished run, and what makes updates possible.
    const variantCell = get(r, 'variant');
    const found =
      (sku ? bySku.get(sku.toLowerCase()) : undefined) ??
      (bc.value ? byBarcode.get(bc.value) : undefined) ??
      byName.get(`${name} ${variantCell}`.trim().toLowerCase());

    if (found) {
      const reason = sku && bySku.has(sku.toLowerCase())
        ? `SKU ${sku}`
        : bc.value && byBarcode.has(bc.value)
          ? `barcode ${bc.value}`
          : 'same name';

      if (!found.id) {
        alreadyOnShelf.push({ row, name, reason });
        return;
      }

      // A blank cell means "I did not fill this in", never "erase it".
      // The shop adding cost prices this week must not wipe the
      // barcodes it scanned last week.
      const merged: ProductDraft = {
        id: found.id,
        name,
        variant: variantCell || found.variant || '',
        sku: sku || found.sku || '',
        barcode: bc.value || found.barcode || '',
        category: get(r, 'category') || found.category || '',
        brand: get(r, 'brand') || found.brand || '',
        cost_price: costRaw === '' ? (found.cost_price ?? 0) : cost,
        sell_price: sell,
        reorder_level: get(r, 'reorder') === '' ? (found.reorder_level ?? 0) : num('reorder'),
      };

      const changes: FieldChange[] = [];
      const note = (field: FieldChange['field'], from: string | number | null | undefined, to: string | number) => {
        const a = from ?? '';
        if (String(a) !== String(to) && to !== '') changes.push({ field, from: a === '' ? null : a, to });
      };
      note('sell_price', found.sell_price, merged.sell_price);
      note('cost_price', found.cost_price, merged.cost_price);
      note('reorder_level', found.reorder_level, merged.reorder_level);
      note('barcode', found.barcode ?? '', merged.barcode);
      note('category', found.category, merged.category);
      note('brand', found.brand, merged.brand);
      note('variant', found.variant, merged.variant);

      if (changes.length) updates.push({ row, id: found.id, name, draft: merged, changes });
      else alreadyOnShelf.push({ row, name, reason });
      return;
    }

    rows.push({
      row,
      warnings,
      draft: {
        name,
        variant: get(r, 'variant'),
        sku,
        barcode: bc.value,
        category: get(r, 'category'),
        brand: get(r, 'brand'),
        cost_price: cost,
        sell_price: sell,
        reorder_level: num('reorder'),
        opening_stock: num('stock'),
      },
    });
  });

  return { rows, errors, ignoredColumns: ignored, examplesSkipped, alreadyOnShelf, updates };
}

/** The template's headings, in order. Also what the download is built from. */
export const TEMPLATE_HEADERS = [
  'Name',
  'Variant',
  'SKU',
  'Barcode',
  'Category',
  'Brand',
  'Cost',
  'Sell price',
  'Opening stock',
  'Alert below',
] as const;
