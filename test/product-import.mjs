// The importer's arithmetic and its refusals. Everything here is a
// mistake a shop actually makes in a spreadsheet.
import { build } from 'esbuild';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('..', import.meta.url).pathname;
const dir = await mkdtemp(path.join(tmpdir(), 'bp-imp-'));
const out = path.join(dir, 'imp.mjs');
await build({
  entryPoints: [path.join(root, 'lib/import/products.ts')],
  bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent',
  alias: { '@/lib': path.join(root, 'lib') },
});
const { parseProductSheet, randsToCents, readBarcode } = await import(pathToFileURL(out).href);

let fails = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) fails++;
};

// ── money ────────────────────────────────────────────────────────
ok('12.99 is 1299 cents, not 1298', randsToCents(12.99) === 1299, String(randsToCents(12.99)));
ok('0.07 is 7 cents', randsToCents(0.07) === 7, String(randsToCents(0.07)));
ok('129,00 (SA comma) is 12900', randsToCents('129,00') === 12900, String(randsToCents('129,00')));
ok('R 1 299,50 is 129950', randsToCents('R 1 299,50') === 129950, String(randsToCents('R 1 299,50')));
ok('1,299.00 (thousands) is 129900', randsToCents('1,299.00') === 129900, String(randsToCents('1,299.00')));
ok('blank is null', randsToCents('') === null);
ok('"abc" is null', randsToCents('abc') === null);

// ── barcodes ─────────────────────────────────────────────────────
ok('leading zero kept as text', readBarcode('0601234567890').value === '0601234567890');
ok('scientific notation refused', readBarcode('6.00123e+12').value === '' && !!readBarcode('6.00123e+12').warning);
ok('numeric barcode becomes digits', readBarcode(6001234567890).value === '6001234567890');
ok('short barcode warns but is kept', readBarcode('123').value === '123' && !!readBarcode('123').warning);

// ── sheets ───────────────────────────────────────────────────────
const H = ['Name','Variant','SKU','Barcode','Category','Brand','Cost','Sell price','Opening stock','Alert below'];
const sheet = (...rows) => parseProductSheet([H, ...rows]);

let r = sheet(['Gel Polish','Ruby Red','NL-001','6001234567890','Nails','ColorLux','45.00','129.00','10','3']);
ok('a good row parses', r.rows.length === 1 && r.errors.length === 0);
ok('  cost 4500 / sell 12900', r.rows[0]?.draft.cost_price === 4500 && r.rows[0]?.draft.sell_price === 12900);
ok('  stock 10, reorder 3', r.rows[0]?.draft.opening_stock === 10 && r.rows[0]?.draft.reorder_level === 3);

r = sheet(['','','X','','','','10','20','','']);
ok('nameless row refused', r.errors.some(e => e.field === 'name'));

r = sheet(['Lash Glue','','','','','','','','','']);
ok('no selling price refused', r.errors.some(e => e.field === 'sell'));

r = sheet(['Lash Glue','','','','','','200','100','','']);
ok('cost above sell refused', r.errors.some(e => e.field === 'cost'), r.errors[0]?.message);

r = sheet(['A','','SK1','','','','','10','',''], ['B','','SK1','','','','','20','','']);
ok('duplicate SKU inside the file refused', r.errors.some(e => /also on row 2/.test(e.message)));

r = sheet(['A','','','6001234567890','','','','10','',''], ['B','','','6001234567890','','','','20','','']);
ok('duplicate barcode inside the file refused', r.errors.some(e => /also on row 2/.test(e.message)));

r = parseProductSheet([H, ['A','','SK9','','','','','10','','']], [{ sku: 'sk9', barcode: null, name: 'Existing' }]);
ok('SKU already on the shelf is SKIPPED, not refused', r.errors.length === 0 && r.rows.length === 0 && r.alreadyOnShelf.length === 1);

r = parseProductSheet([H, ['A','','','6001234567890','','','','10','','']], [{ sku: '', barcode: '6001234567890', name: 'Existing' }]);
ok('barcode already on the shelf is skipped', r.errors.length === 0 && r.alreadyOnShelf.length === 1);

r = parseProductSheet([H, ['Towel','Large','','','','','','50','','']], [{ sku: '', barcode: null, name: 'Towel', variant: 'Large' }]);
ok('no SKU, no barcode — matched on name+variant and skipped', r.alreadyOnShelf.length === 1 && r.rows.length === 0);

r = parseProductSheet([H, ['Towel','Small','','','','','','50','','']], [{ sku: '', barcode: null, name: 'Towel', variant: 'Large' }]);
ok('a different variant of the same name still imports', r.rows.length === 1);

r = parseProductSheet([H,
  ['A','','SK9','','','','','10','',''],
  ['B','','SKNEW','','','','','20','','']],
  [{ sku: 'sk9', barcode: null, name: 'Existing' }]);
ok('a part-run file re-imports only what is missing', r.rows.length === 1 && r.alreadyOnShelf.length === 1 && r.errors.length === 0);

r = sheet(['Lash Glue','','','','','','','89.99','','']);
ok('no cost is allowed, with a warning', r.rows.length === 1 && r.rows[0].warnings.length === 1);

r = parseProductSheet([['Product','Price','Nonsense'], ['Towel','50','x']]);
ok('alternative headings understood', r.rows.length === 1 && r.rows[0].draft.sell_price === 5000);
ok('unknown column reported, not silently dropped', r.ignoredColumns.includes('Nonsense'));

r = parseProductSheet([['Variant','SKU'], ['a','b']]);
ok('missing Name/Sell columns refused up front', r.errors.length === 2 && r.rows.length === 0);

r = parseProductSheet([]);
ok('empty sheet refused', r.errors.length === 1);

r = parseProductSheet([H, ['','','','','','','','','',''], ['Towel','','','','','','','50','','']]);
ok('blank rows skipped, numbering still matches Excel', r.rows.length === 1 && r.rows[0].row === 2);

r = sheet(['Good','','','','','','','10','',''], ['','','','','','','','','',''], ['Bad','','','','','','99','1','','']);
ok('one bad row does not lose the good ones', r.rows.length === 1 && r.errors.length === 1);

r = sheet(['EXAMPLE — delete this row','x','','','','','45','129','',''], ['Towel','','','','','','','50','','']);
ok('template sample rows are skipped, not imported', r.rows.length === 1 && r.examplesSkipped === 1, `rows=${r.rows.length} skipped=${r.examplesSkipped}`);
ok('  and the real row survives', r.rows[0]?.draft.name === 'Towel');

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
