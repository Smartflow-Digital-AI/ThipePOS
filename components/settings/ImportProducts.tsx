'use client';

// ═══════════════════════════════════════════════════════════════════
//  BULK PRODUCT IMPORT
//
//  A shop opening its shelf in this app types every product by hand:
//  a day's work and a hundred chances to mistype a price. Most of
//  them already have the list in a spreadsheet from their supplier.
//
//  Nothing is written until the whole file has been checked and the
//  shop has looked at what will be created. A half-finished import is
//  worse than none — nobody can tell which half landed.
//
//  Writing goes through saveProduct(), the same call the Add Product
//  form makes, so categories and brands are created the same way,
//  blank barcodes become NULL the same way, and opening stock lands
//  as a ledger movement the same way.
// ═══════════════════════════════════════════════════════════════════

import { useRef, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, X,
} from 'lucide-react';
import { usePos } from '@/lib/store';
import { money } from '@/lib/types';
import { Modal } from '@/components/ui/Modal';
import { saveProduct, fetchCatalogue } from '@/lib/supabase/catalogue';
import { STORE } from '@/lib/data/seed';
import { parseProductSheet, type ParsedImport } from '@/lib/import/products';
import { readCsv, readXlsx } from '@/lib/import/xlsx';

type Phase = 'pick' | 'preview' | 'working' | 'done';

export function ImportProducts({ open, onClose }: { open: boolean; onClose: () => void }) {
  const products = usePos((s) => s.products);
  const setCatalogue = usePos((s) => s.setCatalogue);

  const [phase, setPhase] = useState<Phase>('pick');
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<ParsedImport | null>(null);
  const [readError, setReadError] = useState('');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [failures, setFailures] = useState<{ name: string; error: string }[]>([]);
  const [created, setCreated] = useState(0);
  const [updated, setUpdated] = useState(0);
  const [doUpdates, setDoUpdates] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const reset = () => {
    setPhase('pick'); setParsed(null); setReadError(''); setFileName('');
    setFailures([]); setCreated(0); setUpdated(0); setDoUpdates(false);
    setProgress({ done: 0, total: 0 });
    if (input.current) input.current.value = '';
  };

  const close = () => { reset(); onClose(); };

  const take = async (file: File) => {
    setReadError('');
    setFileName(file.name);
    try {
      const grid = file.name.toLowerCase().endsWith('.csv')
        ? readCsv(await file.text())
        : readXlsx(new Uint8Array(await file.arrayBuffer()));

      // Checked against what is already on the shelf, so a second
      // upload of the same file cannot quietly double the catalogue.
      setParsed(
        parseProductSheet(
          grid,
          products.map((p) => ({
            id: p.id,
            sku: p.sku,
            barcode: p.barcode ?? null,
            name: p.name,
            variant: p.variant,
            category: p.category,
            brand: p.brand,
            cost_price: p.cost_price,
            sell_price: p.sell_price,
            reorder_level: p.reorder_level,
          }))
        )
      );
      setPhase('preview');
    } catch (e) {
      setReadError((e as Error).message || 'That file could not be read.');
    }
  };

  const run = async () => {
    if (!parsed) return;
    const work = [
      ...parsed.rows.map((r) => r.draft),
      ...(doUpdates ? parsed.updates.map((u) => u.draft) : []),
    ];
    setPhase('working');
    setProgress({ done: 0, total: work.length });

    const bad: { name: string; error: string }[] = [];
    let made = 0;
    let changed = 0;

    // One at a time, on purpose. saveProduct creates categories and
    // brands as it goes; firing them in parallel makes two rows with
    // the same new brand race and create it twice.
    for (const [i, draft] of work.entries()) {
      const res = await saveProduct(draft, STORE.id);
      if (res.ok) draft.id ? changed++ : made++;
      else bad.push({ name: draft.name, error: res.error ?? 'Could not be saved' });
      setProgress({ done: i + 1, total: work.length });
    }

    const fresh = await fetchCatalogue();
    if (fresh.ok && fresh.products?.length) setCatalogue(fresh.products);

    setCreated(made);
    setUpdated(changed);
    setFailures(bad);
    setPhase('done');
  };

  const blocked = (parsed?.errors.length ?? 0) > 0;

  return (
    <Modal
      open={open}
      onClose={phase === 'working' ? undefined : close}
      title="Import products from a spreadsheet"
      subtitle={phase === 'pick' ? 'Excel (.xlsx) or CSV' : fileName}
      width="max-w-2xl"
      dismissable={phase !== 'working'}
    >
      {phase === 'pick' && (
        <div className="flex flex-col gap-4">
          <a
            href="/product-import-template.xlsx"
            download
            className="flex items-center gap-3 rounded-lg border border-line p-3.5 hover:bg-raised transition-colors"
          >
            <Download size={17} className="text-brand flex-none" />
            <span className="flex-1">
              <span className="block text-sm font-medium">Download the template</span>
              <span className="block text-xs text-faint">
                Headings already set, with notes on each column and two example rows to type over
              </span>
            </span>
          </a>

          <label className="flex items-center gap-3 rounded-lg border border-dashed border-line p-5 hover:bg-raised transition-colors cursor-pointer">
            <Upload size={17} className="text-dim flex-none" />
            <span className="flex-1">
              <span className="block text-sm font-medium">Choose your filled-in file</span>
              <span className="block text-xs text-faint">Nothing is saved until you have seen the preview</span>
            </span>
            <input
              ref={input}
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void take(f);
              }}
            />
          </label>

          {readError && (
            <div className="text-sm rounded-lg border border-bad bg-bad-soft text-bad p-3">{readError}</div>
          )}
        </div>
      )}

      {phase === 'preview' && parsed && (
        <div className="flex flex-col gap-4">
          {blocked ? (
            <div className="rounded-lg border border-bad bg-bad-soft p-3.5">
              <div className="flex items-center gap-2 text-bad font-medium text-sm mb-2">
                <AlertTriangle size={15} />
                {parsed.errors.length} {parsed.errors.length === 1 ? 'problem' : 'problems'} — nothing has been imported
              </div>
              <ul className="text-sm text-dim space-y-1 max-h-52 overflow-y-auto">
                {parsed.errors.slice(0, 40).map((e, i) => (
                  <li key={i}>
                    <span className="num text-ink">Row {e.row}</span> — {e.message}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-faint mt-2">
                Fix these in the spreadsheet and choose the file again. The row numbers match Excel.
              </p>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-ok text-sm">
              <CheckCircle2 size={15} />
              {parsed.rows.length} {parsed.rows.length === 1 ? 'product' : 'products'} ready to import
            </div>
          )}

          {parsed.updates.length > 0 && (
            <div className="rounded-lg border border-line p-3.5">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={doUpdates}
                  onChange={(e) => setDoUpdates(e.target.checked)}
                />
                <span>
                  <span className="block text-sm font-medium">
                    Also update {parsed.updates.length}{' '}
                    {parsed.updates.length === 1 ? 'product' : 'products'} already here
                  </span>
                  <span className="block text-xs text-faint mt-0.5">
                    A blank cell never erases what is already saved.
                  </span>
                </span>
              </label>

              {(() => {
                const priced = parsed.updates.filter((u) =>
                  u.changes.some((c) => c.field === 'sell_price')
                );
                return priced.length > 0 ? (
                  <div className="mt-3 rounded border border-warn bg-warn-soft p-2.5">
                    <div className="text-sm text-warn font-medium">
                      {priced.length} selling {priced.length === 1 ? 'price changes' : 'prices change'}
                    </div>
                    <ul className="text-xs text-dim mt-1 space-y-0.5 max-h-28 overflow-y-auto">
                      {priced.slice(0, 25).map((u) => {
                        const c = u.changes.find((x) => x.field === 'sell_price')!;
                        return (
                          <li key={u.row}>
                            {u.name} — <span className="num">{money(Number(c.from ?? 0))}</span> →{' '}
                            <span className="num text-ink">{money(Number(c.to))}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null;
              })()}
            </div>
          )}

          {parsed.alreadyOnShelf.length > 0 && (
            <p className="text-xs text-faint">
              {parsed.alreadyOnShelf.length} already on the shelf and skipped
              {parsed.alreadyOnShelf.length <= 6
                ? `: ${parsed.alreadyOnShelf.map((a) => a.name).join(', ')}`
                : '.'}
            </p>
          )}
          {parsed.examplesSkipped > 0 && (
            <p className="text-xs text-faint">
              {parsed.examplesSkipped} example {parsed.examplesSkipped === 1 ? 'row' : 'rows'} from the
              template skipped.
            </p>
          )}
          {parsed.ignoredColumns.length > 0 && (
            <p className="text-xs text-faint">
              Columns ignored: {parsed.ignoredColumns.join(', ')}
            </p>
          )}

          {parsed.rows.length > 0 && (
            <div className="rounded-lg border border-line overflow-hidden">
              <div className="max-h-64 overflow-y-auto">
                <table className="w-full text-sm">
                  <thead className="bg-raised sticky top-0">
                    <tr className="text-left text-2xs uppercase tracking-wider text-faint">
                      <th className="px-3 py-2 font-medium">Product</th>
                      <th className="px-3 py-2 font-medium hidden sm:table-cell">Category</th>
                      <th className="px-3 py-2 font-medium text-right">Sell</th>
                      <th className="px-3 py-2 font-medium text-right">Stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.rows.map((r) => (
                      <tr key={r.row} className="border-t border-line align-top">
                        <td className="px-3 py-2">
                          <div className="font-medium">
                            {r.draft.name} <span className="text-dim">{r.draft.variant}</span>
                          </div>
                          {r.warnings.map((w, i) => (
                            <div key={i} className="text-2xs text-warn mt-0.5">{w}</div>
                          ))}
                        </td>
                        <td className="px-3 py-2 text-dim hidden sm:table-cell">{r.draft.category || '—'}</td>
                        <td className="px-3 py-2 text-right num">{money(r.draft.sell_price)}</td>
                        <td className="px-3 py-2 text-right num text-dim">{r.draft.opening_stock ?? 0}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex gap-2 justify-end">
            <button className="btn-ghost" onClick={reset}>Choose another file</button>
            <button
              className="btn-primary"
              disabled={blocked || parsed.rows.length + (doUpdates ? parsed.updates.length : 0) === 0}
              onClick={() => void run()}
            >
              <FileSpreadsheet size={15} /> Import{' '}
              {parsed.rows.length + (doUpdates ? parsed.updates.length : 0)}
            </button>
          </div>
        </div>
      )}

      {phase === 'working' && (
        <div className="py-8 text-center">
          <Loader2 size={22} className="animate-spin mx-auto text-brand mb-3" />
          <div className="text-sm font-medium">
            Importing {progress.done} of {progress.total}
          </div>
          <p className="text-xs text-faint mt-1">Leave this open until it finishes.</p>
        </div>
      )}

      {phase === 'done' && (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-ok">
            <CheckCircle2 size={17} />
            <span className="font-medium">
              {created} {created === 1 ? 'product' : 'products'} added
              {updated > 0 && `, ${updated} updated`}
            </span>
          </div>

          {failures.length > 0 && (
            <div className="rounded-lg border border-bad bg-bad-soft p-3.5">
              <div className="flex items-center gap-2 text-bad font-medium text-sm mb-2">
                <X size={15} /> {failures.length} could not be saved
              </div>
              <ul className="text-sm text-dim space-y-1 max-h-40 overflow-y-auto">
                {failures.map((f, i) => (
                  <li key={i}><span className="text-ink">{f.name}</span> — {f.error}</li>
                ))}
              </ul>
              <p className="text-xs text-faint mt-2">
                The rest went in. Fix these in the spreadsheet and import just those rows.
              </p>
            </div>
          )}

          <div className="flex gap-2 justify-end">
            <button className="btn-ghost" onClick={reset}>Import another file</button>
            <button className="btn-primary" onClick={close}>Done</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
