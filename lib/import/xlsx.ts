// ═══════════════════════════════════════════════════════════════════
//  READING AN .xlsx, WITHOUT A SPREADSHEET LIBRARY
//
//  The obvious choice, SheetJS on npm, is frozen at 0.18.5 with two
//  unfixed high-severity advisories (prototype pollution and a ReDoS)
//  — the maintained builds moved off the registry. ExcelJS carries
//  three advisories and unpacks to 21MB. Neither belongs in a till
//  that handles money.
//
//  An .xlsx is a zip of XML, and we only ever read a flat grid of
//  text and numbers out of the first sheet. fflate unzips it (clean,
//  tiny, tree-shakes to a few KB) and the rest is below.
//
//  What this deliberately does NOT do: formulas (the cached value is
//  read instead), dates, styles, merged cells, multiple sheets. A
//  product list needs none of them.
// ═══════════════════════════════════════════════════════════════════

import { unzipSync, strFromU8 } from 'fflate';

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
};

function decode(xml: string): string {
  return xml.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X'
        ? parseInt(code.slice(2), 16)
        : parseInt(code.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

/** Every <t> inside one shared string, joined — rich text arrives split
 *  across runs, and a product called "Gel Polish" must not come back
 *  as "Gel" because somebody bolded one word. */
function sharedStrings(xml: string): string[] {
  const out: string[] = [];
  for (const si of xml.split('<si>').slice(1)) {
    const body = si.split('</si>')[0] ?? '';
    let text = '';
    for (const m of body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) text += m[1];
    out.push(decode(text));
  }
  return out;
}

/** "BC12" → 54. Column letters are base-26 with no zero. */
function columnIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/**
 * The first worksheet as a grid. Blank cells are '', so column
 * positions stay aligned with the header even when the shop leaves
 * gaps.
 */
export function readXlsx(data: Uint8Array): (string | number)[][] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data);
  } catch {
    throw new Error('That file is not a readable .xlsx. Re-save it from Excel as "Excel Workbook".');
  }

  const sheetName = Object.keys(files)
    .filter((f) => /^xl\/worksheets\/sheet\d+\.xml$/.test(f))
    .sort()[0];
  if (!sheetName) throw new Error('No worksheet found in that file.');

  const strings = files['xl/sharedStrings.xml']
    ? sharedStrings(strFromU8(files['xl/sharedStrings.xml']))
    : [];

  const xml = strFromU8(files[sheetName]);
  const grid: (string | number)[][] = [];

  for (const rowMatch of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells: (string | number)[] = [];
    for (const c of (rowMatch[1] ?? '').matchAll(/<c([^>]*)>([\s\S]*?)<\/c>|<c([^>]*)\/>/g)) {
      const attrs = c[1] ?? c[3] ?? '';
      const body = c[2] ?? '';
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const type = /t="([^"]+)"/.exec(attrs)?.[1] ?? 'n';
      const at = ref ? columnIndex(ref) : cells.length;
      while (cells.length < at) cells.push('');

      let value: string | number = '';
      if (type === 'inlineStr') {
        let text = '';
        for (const m of body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) text += m[1];
        value = decode(text);
      } else {
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        if (v !== undefined) {
          if (type === 's') value = strings[Number(v)] ?? '';
          else if (type === 'str') value = decode(v);
          else {
            const n = Number(v);
            value = Number.isFinite(n) ? n : decode(v);
          }
        }
      }
      cells[at] = value;
    }
    grid.push(cells);
  }

  return grid;
}

/**
 * CSV, for a shop that exports one instead.
 *
 * Quoted fields may hold commas, newlines and doubled quotes. Excel
 * writes a UTF-8 BOM, which would otherwise make the first heading
 * unrecognisable.
 */
export function readCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ',' || ch === ';') { row.push(field); field = ''; continue; }
    if (ch === '\r') continue;
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue; }
    field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}
