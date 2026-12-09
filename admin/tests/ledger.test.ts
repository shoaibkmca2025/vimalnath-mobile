import assert from 'node:assert/strict';
import { test } from 'node:test';

import { adjustmentId, balanceText, cancellable, statementRows, type LedgerLine, type LedgerStatement } from '../src/data/ledger.ts';

const line = (extra: Partial<LedgerLine>): LedgerLine => ({ ref: 'x', date: '2026-12-09', voucher: 'OP-1', type: 'payment', particulars: '', debit: 0, credit: 0, balance: 0, ...extra });

test('ledger: Dr and Cr read from each side’s point of view', () => {
  assert.equal(balanceText('customer', 1200), '₹1,200 Dr');
  assert.equal(balanceText('customer', -300.5), '₹300.50 Cr');
  assert.equal(balanceText('supplier', 1200), '₹1,200 Cr');
  assert.equal(balanceText('supplier', -50), '₹50 Dr');
  assert.equal(balanceText('customer', 0), '₹0');
});

test('ledger: only a payment or adjustment not already reversed can be cancelled', () => {
  const paid = line({ voucher: 'OP-7', credit: 500 });
  const voided = line({ voucher: 'BP-3', credit: 200 });
  const lines = [paid, voided, line({ voucher: 'BP-3', type: 'payment_cancelled', debit: 200 }), line({ voucher: 'VSC-12', type: 'sale', debit: 900 })];
  assert.equal(cancellable(paid, lines), true);
  assert.equal(cancellable(voided, lines), false);
  assert.equal(cancellable(lines[3]!, lines), false);
  // A return's money line carries the return's number, not a payment voucher.
  assert.equal(cancellable(line({ voucher: 'RET-4', type: 'payment' }), lines), false);

  const opening = line({ voucher: 'OB-2', type: 'opening', debit: 2500 });
  const journal = line({ voucher: 'JV-5', type: 'journal', credit: 100 });
  const withReversal = [opening, journal, line({ voucher: 'JV-5', type: 'adjustment_cancelled', debit: 100 })];
  assert.equal(adjustmentId(opening, withReversal), '2');
  assert.equal(adjustmentId(journal, withReversal), null);
});

test('ledger: the statement as CSV rows, brought forward to carried forward', () => {
  const statement = {
    account: { party: 'customer' },
    from: '2026-04-01',
    to: '2026-12-09',
    opening: 1000,
    lines: [line({ voucher: 'VSC-9', type: 'sale', particulars: 'Sale · order VSC-9', debit: 500, balance: 1500 }), line({ voucher: 'OP-3', particulars: 'Payment received · UPI', credit: 1500, balance: 0 })],
    totals: { debit: 500, credit: 1500 },
    closing: 0,
  } as unknown as LedgerStatement;
  assert.deepEqual(statementRows(statement), [
    ['2026-04-01', '', 'Opening', 'Balance brought forward', '', '', '₹1,000 Dr'],
    ['2026-12-09', 'VSC-9', 'Sale', 'Sale · order VSC-9', 500, '', '₹1,500 Dr'],
    ['2026-12-09', 'OP-3', 'Payment', 'Payment received · UPI', '', 1500, '₹0'],
    ['2026-12-09', '', 'Closing', 'Balance carried forward', 500, 1500, '₹0'],
  ]);
});
