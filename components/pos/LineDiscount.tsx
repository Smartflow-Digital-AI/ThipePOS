'use client';

// ═══════════════════════════════════════════════════════════════════
//  TAKING MONEY OFF A LINE
//
//  Every discount is a manager override, written to the audit trail
//  with who asked, who approved and how much. A till where a cashier
//  can quietly knock R50 off a bundle is a till that leaks, and the
//  leak is invisible until stocktake.
//
//  Two deliberate limits:
//
//   * never below cost — the shop would pay the customer to shop
//   * never more than the line is worth — a negative line would
//     silently turn a sale into a refund with no paperwork
// ═══════════════════════════════════════════════════════════════════

import { useMemo, useState } from 'react';
import { Percent, Tag } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { MoneyInput } from '@/components/ui/MoneyInput';
import { OverrideGate } from '@/components/pos/OverrideGate';
import { usePos } from '@/lib/store';
import { money, type CartLine } from '@/lib/types';

const QUICK = [5, 10, 15, 20];

export function LineDiscount({
  line,
  onClose,
}: {
  line: CartLine | null;
  onClose: () => void;
}) {
  const products = usePos((s) => s.products);
  const setLineDiscount = usePos((s) => s.setLineDiscount);

  const [cents, setCents] = useState(0);
  const [gate, setGate] = useState(false);

  const product = products.find((p) => p.id === line?.product_id);
  const gross = line ? line.unit_price * line.qty : 0;

  // The floor is cost, not zero. Selling below what the shop paid is
  // the one discount that is never a good deal, and a cashier under
  // pressure cannot do that arithmetic at the counter.
  //
  // Two sources, because the two surfaces know different things. The
  // office has real cost prices. The till has none — till_catalogue
  // omits cost_price, so catalogue.ts fills it with 0, which quietly
  // made this floor zero and let a manager discount a line to nothing.
  // max_discount comes from till_discount_floor (0008) and is the
  // per-unit cap the till can enforce without being told cost.
  //
  // If NEITHER is known the floor is the line itself: cap at the gross
  // so a discount can never make a line negative, and let the rest be
  // the manager's call. Silently allowing a free item is the one
  // outcome this must not have.
  const qty = line?.qty ?? 0;
  const perUnitCap =
    product?.max_discount != null
      ? product.max_discount
      : product && product.cost_price > 0
        ? Math.max(0, product.sell_price - product.cost_price)
        : null;
  const maxDiscount =
    perUnitCap != null ? Math.max(0, Math.min(gross, perUnitCap * qty)) : gross;

  const tooDeep = cents > maxDiscount;
  const result = Math.max(0, gross - cents);

  const quick = useMemo(
    () => QUICK.map((pct) => ({ pct, amount: Math.round((gross * pct) / 100) })),
    [gross]
  );

  if (!line) return null;

  const apply = () => {
    setLineDiscount(line.product_id, cents);
    setCents(0);
    setGate(false);
    onClose();
  };

  return (
    <>
      <Modal
        open={!gate}
        onClose={onClose}
        title="Discount"
        subtitle={`${line.name} ${line.variant}`.trim()}
        width="max-w-sm"
      >
        <div className="p-5">
          <div className="flex items-baseline justify-between mb-4">
            <span className="text-sm text-dim">Line total</span>
            <span className="num text-lg">{money(gross)}</span>
          </div>

          <div className="grid grid-cols-4 gap-2 mb-4">
            {quick.map((q) => (
              <button
                key={q.pct}
                onClick={() => setCents(q.amount)}
                className={`h-11 rounded-lg border text-sm font-medium transition-colors ${
                  cents === q.amount
                    ? 'bg-brand-soft border-brand-line text-brand'
                    : 'bg-panel border-line text-dim hover:text-ink'
                }`}
              >
                {q.pct}%
              </button>
            ))}
          </div>

          <MoneyInput
            label="Amount off"
            valueCents={cents}
            onChange={setCents}
            autoFocus
            numpad
          />

          <div className="flex items-baseline justify-between mb-1">
            <span className="text-sm text-dim">New line total</span>
            <span className={`num text-xl font-semibold ${tooDeep ? 'text-bad' : ''}`}>
              {money(result)}
            </span>
          </div>

          {tooDeep ? (
            <div className="mt-2 px-3 py-2.5 rounded bg-bad-soft border border-bad/25 text-bad text-2xs">
              That is below what the shop paid for it. The most you can take off
              is <strong>{money(maxDiscount)}</strong>.
            </div>
          ) : cents > 0 ? (
            <div className="mt-2 text-2xs text-dim">
              A manager needs to approve this.
            </div>
          ) : null}

          <div className="mt-5 flex gap-2">
            <button className="btn-ghost flex-1" onClick={onClose}>
              Cancel
            </button>
            <button
              className="btn-primary flex-1"
              disabled={cents <= 0 || tooDeep}
              onClick={() => setGate(true)}
            >
              <Tag size={15} /> Approve
            </button>
          </div>

          {line.discount > 0 && (
            <button
              className="btn-ghost w-full mt-2 text-2xs"
              onClick={() => {
                setLineDiscount(line.product_id, 0);
                onClose();
              }}
            >
              Remove the {money(line.discount)} already off this line
            </button>
          )}
        </div>
      </Modal>

      <OverrideGate
        open={gate}
        action="line_discount"
        detail={`${money(cents)} off ${line.name} ${line.variant}`.trim()}
        title="Approve discount"
        because={`${money(cents)} off ${line.name} — new total ${money(result)}`}
        onApproved={apply}
        onCancel={() => setGate(false)}
      />
    </>
  );
}
