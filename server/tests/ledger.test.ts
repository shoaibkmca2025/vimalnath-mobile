import assert from 'node:assert/strict';
import { test } from 'node:test';

import type postgres from 'postgres';

import { createApp } from '../src/app.ts';
import { billingRoutes } from '../src/billing.ts';
import { customerBalance } from '../src/gst.ts';
import { importSeed } from '../src/import-data.ts';
import { age, financialYear, ledgerRoutes } from '../src/ledger.ts';
import { migrate } from '../src/migrate.ts';
import { orderAdminRoutes } from '../src/orders.ts';
import { storeCredit } from '../src/returns.ts';
import { purchaseRoutes, supplierRoutes } from '../src/purchases.ts';
import { adminRoutes, issuePasswordLink, sha256 } from '../src/staff.ts';
import { accountStatement } from '../src/statement.ts';
import { seed } from './seed-fixture.ts';
import { needsDatabase as skip, testDatabase } from './test-db.ts';

const ORIGIN = 'https://admin.example.com';
const PASSWORD = 'correct horse battery';
let app: ReturnType<typeof createApp>;
let sql: postgres.Sql;
let next = 0;
const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const daysAgo = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

testDatabase('ledger', async (client) => {
  sql = client;
  await migrate(sql);
  await importSeed(sql, seed);
  await sql`update gst_settings set legal_name = 'Vimalnath Sales Corporation', gstin = '27AAPFU0939F1ZV', address = 'Nashik', invoice_prefix = 'VSC'`;
  app = createApp({ adminOrigin: ORIGIN, production: false, trustProxy: true, checkDatabase: async () => 1, requestsPerMinute: 100000 });
  const admin = adminRoutes(sql, { adminOrigin: ORIGIN, production: false, trustProxy: true });
  admin.route('/orders', orderAdminRoutes(sql));
  admin.route('/billing', billingRoutes(sql));
  admin.route('/purchases', purchaseRoutes(sql));
  admin.route('/suppliers', supplierRoutes(sql));
  admin.route('/ledger', ledgerRoutes(sql));
  app.route('/v1/admin', admin);
});

const send = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
  app.request(`/v1/admin${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1', ...headers } });

async function staff(role: 'owner' | 'sales' | 'accountant') {
  const email = `${role}${++next}@example.com`;
  const [row] = await sql`insert into staff_users (name, email, role) values (${`${role} ${next}`}, ${email}, ${role}) returning id`;
  const token = new URL(await issuePasswordLink(sql, row!.id, ORIGIN)).searchParams.get('token');
  await send('/auth/set-password', 'POST', { token, password: PASSWORD });
  const res = await send('/auth/sign-in', 'POST', { email, password: PASSWORD });
  return { Cookie: res.headers.get('set-cookie')!.split(';')[0]! };
}

/** A step that must succeed; gives back its answer. */
async function ok<T = Record<string, unknown>>(headers: Record<string, string>, path: string, body?: unknown, method = 'POST'): Promise<T> {
  const res = await send(path, method, body, headers);
  const answer = (await res.json()) as T & { error?: { message: string } };
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${answer.error?.message}`);
  return answer;
}
async function refused(headers: Record<string, string>, path: string, body: unknown, status: number) {
  const res = await send(path, 'POST', body, headers);
  assert.equal(res.status, status, `${path} should be refused with ${status}`);
  return ((await res.json()) as { error: { message: string; field?: string } }).error;
}

async function customer(name: string) {
  const [row] = await sql`insert into customers (name, phone) values (${name}, '98220 00000') returning id`;
  const [device] = await sql`insert into app_devices (label, name, phone, token_hash, customer_id) values (${name}, ${name}, '98220 00000', ${sha256(`d${++next}`)}, ${row!.id}) returning id`;
  return { id: row!.id as number, device: device!.id as number };
}

/** An order placed some days ago, delivered (a day after placing) unless another status is given. */
async function order(device: number, amount: number, placedDaysAgo: number, status = 'delivered', bill: number | null = null) {
  const n = ++next;
  const [row] = await sql`
    insert into orders (number, device_id, client_event_id, client_order_id, customer, total, bill_amount, placed_at, status)
    values (${`VSC-${n}`}, ${device}, ${`e${n}`}, ${`o${n}`}, 'Buyer', ${amount}, ${bill}, now() - make_interval(days => ${placedDaysAgo}), ${status}) returning id, number`;
  if (status === 'delivered') await sql`insert into order_events (order_id, status, at, by) values (${row!.id}, 'delivered', now() - make_interval(days => ${placedDaysAgo - 1}), 'Asha')`;
  return { id: row!.id as number, number: row!.number as string };
}

/** A posted counter bill to the customer, one GST-free line. */
async function counterBill(owner: Record<string, string>, customerId: number, amount: number, dueDate = today) {
  type Answer = { invoices: { id: string; version: number; number: string; total: number }[] };
  const draft = (
    await ok<Answer>(owner, '/billing/invoices', {
      invoiceDate: today,
      customerName: 'Buyer',
      customerId,
      dueDate,
      items: [{ description: 'Glass cutting', hsn: '9954', qty: 1, unit: 'pcs', rate: amount, gstRate: 0 }],
    })
  ).invoices[0]!;
  const posted = (await ok<Answer>(owner, `/billing/invoices/${draft.id}/finalize`, { version: draft.version })).invoices[0]!;
  assert.equal(posted.total, amount);
  return { id: Number(posted.id), number: posted.number };
}

type Statement = {
  account: { balance: number; name: string };
  opening: number;
  closing: number;
  totals: { debit: number; credit: number };
  lines: { ref: string; date: string; voucher: string; type: string; particulars: string; debit: number; credit: number; balance: number }[];
  openItems: { kind: string; id?: string; voucher: string; remaining: number }[];
  ageing: { notDue: number; d0_30: number; d31_60: number; d61_90: number; d90: number; overdue: number; advance: number };
};
const statementOf = (headers: Record<string, string>, party: 'customers' | 'suppliers', id: number, query = '') => ok<Statement>(headers, `/ledger/${party}/${id}/statement${query}`, undefined, 'GET');
const key = () => `key-${++next}-${Date.now()}`;

test('customer ledger: bills debit, payments credit, a running balance, totals, and a period with its balance brought forward', { skip }, async () => {
  const owner = await staff('owner');
  const buyer = await customer('Ledger Buyer');
  const first = await order(buyer.device, 5000, 10);
  const second = await order(buyer.device, 3000, 5, 'confirmed');
  await order(buyer.device, 999, 4, 'cancelled');
  const shopBill = await counterBill(owner, buyer.id, 1200);

  // ₹2,000 received, the oldest due first: the counter bill (due today), then the delivered order.
  const receipt = await ok<{ vouchers: string[]; allocations: { kind: string; id: number; amount: number }[] }>(owner, `/ledger/customers/${buyer.id}/receipts`, {
    key: key(),
    amount: 2000,
    method: 'upi',
    paidOn: today,
    reference: 'UTR 7781',
  });
  assert.deepEqual(
    receipt.allocations.map((allocation) => [allocation.kind, allocation.id, allocation.amount]),
    [
      ['bill', shopBill.id, 1200],
      ['order', first.id, 800],
    ],
  );

  const ledger = await statementOf(owner, 'customers', buyer.id);
  assert.deepEqual(
    ledger.lines.map((line) => [line.date, line.type, line.debit, line.credit, line.balance]),
    [
      [daysAgo(10), 'sale', 5000, 0, 5000],
      [daysAgo(5), 'sale', 3000, 0, 8000],
      [today, 'sale', 1200, 0, 9200],
      // Saved together, so in voucher order: the bill's payment, then the order's.
      [today, 'payment', 0, 1200, 8000],
      [today, 'payment', 0, 800, 7200],
    ],
  );
  assert.equal(ledger.lines.find((line) => line.voucher === first.number)!.particulars, `Sale · order ${first.number}`);
  assert.match(ledger.lines.find((line) => line.credit === 800)!.particulars, new RegExp(`Payment received · UPI · against ${first.number}`));
  assert.deepEqual([ledger.opening, ledger.totals.debit, ledger.totals.credit, ledger.closing, ledger.account.balance], [0, 9200, 2000, 7200, 7200]);
  // The same as what the bills say is owed, and what the customer's app shows.
  assert.equal(await customerBalance(sql, buyer.id), 7200);
  assert.equal((await accountStatement(sql, buyer.device, today)).outstanding, 7200);

  // From today: the two orders come in as the balance brought forward.
  const period = await statementOf(owner, 'customers', buyer.id, `?from=${today}&to=${today}`);
  assert.deepEqual([period.opening, period.lines.length, period.totals.debit, period.totals.credit, period.closing], [8000, 3, 1200, 2000, 7200]);
  // A period running past today (this financial year) ends today.
  const year = await statementOf(owner, 'customers', buyer.id, `?from=${financialYear(today).from}&to=${financialYear(today).to}`);
  assert.equal((year as unknown as { to: string }).to, today);
  // Up to a week ago: only the first order.
  const earlier = await statementOf(owner, 'customers', buyer.id, `?from=${daysAgo(30)}&to=${daysAgo(7)}`);
  assert.deepEqual([earlier.opening, earlier.lines.length, earlier.closing], [0, 1, 5000]);
  // Open bills: what is left on each.
  assert.deepEqual(
    ledger.openItems.map((item) => [item.kind, item.remaining]).sort(),
    [
      ['order', 3000],
      ['order', 4200],
    ],
  );
  void second;
});

test('payments from the ledger: chosen bills, checks against what each owes, one record per form, and a warning for a repeat', { skip }, async () => {
  const accountant = await staff('accountant');
  const buyer = await customer('Allocation Co');
  const first = await order(buyer.device, 4000, 20);
  const second = await order(buyer.device, 1500, 2);
  const path = `/ledger/customers/${buyer.id}/receipts`;

  // More than a chosen bill owes, allocations not adding up, more than all bills owe, or a card against an order: refused.
  assert.match((await refused(accountant, path, { key: key(), amount: 2000, method: 'cash', paidOn: today, allocations: [{ kind: 'order', id: second.id, amount: 2000 }] }, 400)).message, /more than the bill still owes \(₹1,500\)/);
  assert.match((await refused(accountant, path, { key: key(), amount: 2000, method: 'cash', paidOn: today, allocations: [{ kind: 'order', id: second.id, amount: 1000 }] }, 400)).message, /add up to ₹1,000, not ₹2,000/);
  assert.match((await refused(accountant, path, { key: key(), amount: 9000, method: 'cash', paidOn: today }, 400)).message, /open bills add up to ₹5,500/);
  assert.match((await refused(accountant, path, { key: key(), amount: 100, method: 'card', paidOn: today }, 400)).message, /Orders don’t take card payments/);

  // Split as chosen.
  const once = key();
  const split = { key: once, amount: 2500, method: 'cheque', paidOn: today, reference: 'CHQ 0042', allocations: [{ kind: 'order', id: first.id, amount: 1000 }, { kind: 'order', id: second.id, amount: 1500 }] };
  const saved = await ok<{ vouchers: string[] }>(accountant, path, split);
  assert.equal(saved.vouchers.length, 2);
  // The same form again (Save pressed twice): recorded once.
  assert.match((await refused(accountant, path, split, 409)).message, /already saved/);
  // The same amount on the same day from a new form: a warning first, then recorded when confirmed.
  const repeat = { key: key(), amount: 2500, method: 'cash', paidOn: today };
  assert.equal((await refused(accountant, path, repeat, 409)).field, 'duplicate');
  await ok(accountant, path, { ...repeat, key: key(), confirmDuplicate: true });
  const [{ count }] = (await sql`select count(*)::int as count from order_payments where order_id in ${sql([first.id, second.id])}`) as unknown as [{ count: number }];
  assert.equal(count, 3);
  assert.equal((await statementOf(accountant, 'customers', buyer.id)).account.balance, 500);

  // Sales can't use the Ledger.
  const sales = await staff('sales');
  assert.equal((await send('/ledger/summary', 'GET', undefined, sales)).status, 403);
  assert.equal((await send(path, 'POST', { ...repeat, key: key() }, sales)).status, 403);
});

test('a payment cancelled stays in the ledger with its reversal, for orders, counter bills and suppliers', { skip }, async () => {
  const owner = await staff('owner');
  const buyer = await customer('Reversal Traders');
  const sale = await order(buyer.device, 3000, 3);
  const shopBill = await counterBill(owner, buyer.id, 800);
  const { vouchers } = await ok<{ vouchers: string[] }>(owner, `/ledger/customers/${buyer.id}/receipts`, {
    key: key(),
    amount: 1800,
    method: 'cash',
    paidOn: today,
    allocations: [
      { kind: 'order', id: sale.id, amount: 1000 },
      { kind: 'bill', id: shopBill.id, amount: 800 },
    ],
  });
  assert.equal((await statementOf(owner, 'customers', buyer.id)).account.balance, 2000);
  const [orderVoucher, billVoucher] = [vouchers.find((voucher) => voucher.startsWith('OP-'))!, vouchers.find((voucher) => voucher.startsWith('BP-'))!];

  assert.match((await refused(owner, '/ledger/payments/cancel', { voucher: orderVoucher, reason: '' }, 400)).message, /Say why/);
  await ok(owner, '/ledger/payments/cancel', { voucher: orderVoucher, reason: 'Cheque bounced' });
  await ok(owner, '/ledger/payments/cancel', { voucher: billVoucher, reason: 'Entered twice' });
  assert.equal((await refused(owner, '/ledger/payments/cancel', { voucher: orderVoucher, reason: 'Again' }, 404)).message, 'That payment has already been removed.');

  const ledger = await statementOf(owner, 'customers', buyer.id);
  const of = (voucher: string) => ledger.lines.filter((line) => line.voucher === voucher).map((line) => [line.type, line.debit, line.credit]);
  assert.deepEqual(of(orderVoucher), [
    ['payment', 0, 1000],
    ['payment_cancelled', 1000, 0],
  ]);
  assert.deepEqual(of(billVoucher), [
    ['payment', 0, 800],
    ['payment_cancelled', 800, 0],
  ]);
  assert.match(ledger.lines.find((line) => line.voucher === orderVoucher && line.type === 'payment_cancelled')!.particulars, /Cheque bounced/);
  assert.equal(ledger.account.balance, 3800);
  assert.equal(await customerBalance(sql, buyer.id), 3800);
  const [copy] = await sql`select against, amount::float8 as amount, reason, cancelled_by from payment_cancellations where kind = 'order' and payment_id = ${Number(orderVoucher.slice(3))}`;
  assert.deepEqual([copy!.against, copy!.amount, copy!.reason], [sale.number, 1000, 'Cheque bounced']);

  // The order screen's own remove takes a reason too, and keeps the copy.
  const { vouchers: [again] } = await ok<{ vouchers: string[] }>(owner, `/ledger/customers/${buyer.id}/receipts`, { key: key(), amount: 500, method: 'upi', paidOn: today, confirmDuplicate: true, allocations: [{ kind: 'order', id: sale.id, amount: 500 }] });
  assert.equal((await send(`/orders/payments/${again!.slice(3)}?reason=Wrong%20customer`, 'DELETE', undefined, owner)).status, 200);
  const [removed] = await sql`select reason from payment_cancellations where kind = 'order' and payment_id = ${Number(again!.slice(3))}`;
  assert.equal(removed!.reason, 'Wrong customer');

  // Every cancellation shows in the Ledger's audit.
  const audit = await ok<{ summary: string }[]>(owner, '/ledger/audit', undefined, 'GET');
  assert.ok(audit.some((entry) => entry.summary.includes(`${orderVoucher} cancelled: Cheque bounced`)));
  assert.ok(audit.some((entry) => entry.summary.includes(`OP-${again!.slice(3)}`)));
});

test('returns: credit given back once — set against an order, held as store credit, or refunded in money (credit and payout)', { skip }, async () => {
  const owner = await staff('owner');
  const buyer = await customer('Returns Ledger');
  const sale = await order(buyer.device, 4000, 8);
  const other = await order(buyer.device, 1000, 6);
  const ret = async (amount: number, method: string, extra: Record<string, unknown> = {}) => {
    const [row] = await sql`
      insert into sales_returns (number, kind, order_id, customer_id, customer_name, return_date, reason, status, return_value, settle_amount, created_by)
      values (${`RET-${++next}`}, 'refund', ${sale.id}, ${buyer.id}, 'Returns Ledger', ${today}, 'damaged', 'refunded', ${amount}, ${amount}, 'Asha') returning id, number`;
    const [refund] = await sql`
      insert into refund_transactions (return_id, amount, method, status, paid_on, created_by, completed_by, completed_at, order_id)
      values (${row!.id}, ${amount}, ${method}, 'completed', ${today}, 'Asha', 'Asha', now(), ${(extra.orderId as number | undefined) ?? null}) returning id`;
    if (method === 'adjustment')
      await sql`insert into order_payments (order_id, amount, method, paid_on, note, by, refund_id) values (${extra.orderId as number}, ${amount}, 'return', ${today}, ${`Return ${row!.number}`}, 'Asha', ${refund!.id})`;
    return row!.number as string;
  };
  const balance = async () => (await statementOf(owner, 'customers', buyer.id)).account.balance;
  assert.equal(await balance(), 5000);

  // Refunded in cash: the goods back are a credit, the cash paid out a debit; nothing owed changes.
  const cash = await ret(500, 'cash');
  const ledger = await statementOf(owner, 'customers', buyer.id);
  assert.deepEqual(
    ledger.lines.filter((line) => line.voucher === cash).map((line) => [line.type, line.debit, line.credit]),
    [
      ['return', 0, 500],
      ['refund', 500, 0],
    ],
  );
  assert.equal(await balance(), 5000);

  // Set against the other order: credited once (the order payment it made is that credit, not new money).
  await ret(300, 'adjustment', { orderId: other.id });
  assert.equal(await balance(), 4700);
  assert.equal(await customerBalance(sql, buyer.id), 4700);

  // Store credit: credited when given; spending it on an order is not counted again.
  await ret(200, 'store_credit');
  assert.equal(await balance(), 4500);
  assert.equal(await storeCredit(sql, buyer.id), 200);
  await ok(owner, '/orders/payments', { payments: [{ orderId: sale.id, amount: 200, method: 'store_credit', paidOn: today }] });
  assert.equal(await balance(), 4500);
  assert.equal(await customerBalance(sql, buyer.id), 4500);
});

test('opening balances and adjustments: one opening at a time, a reason to cancel, and counted wherever a balance is', { skip }, async () => {
  const accountant = await staff('accountant');
  const buyer = await customer('Old Books Co');
  const fy = financialYear(today);
  const opening = { key: key(), party: 'customer', partyId: buyer.id, kind: 'opening', side: 'debit', amount: 2500, date: fy.from, note: 'Balance from the old register' };
  const { id: openingId } = await ok<{ id: string }>(accountant, '/ledger/adjustments', opening);
  assert.match((await refused(accountant, '/ledger/adjustments', { ...opening, key: key() }, 409)).message, new RegExp(`already has an opening balance \\(OB-${openingId}\\)`));
  assert.match((await refused(accountant, '/ledger/adjustments', { ...opening, key: key(), kind: 'journal', note: '' }, 400)).message, /Say what it is for/);
  const { id: journalId } = await ok<{ id: string }>(accountant, '/ledger/adjustments', { ...opening, key: key(), kind: 'journal', side: 'credit', amount: 500, date: today, note: 'Rate difference allowed' });

  let ledger = await statementOf(accountant, 'customers', buyer.id);
  assert.deepEqual(
    ledger.lines.map((line) => [line.voucher, line.type, line.debit, line.credit, line.balance]),
    [
      [`OB-${openingId}`, 'opening', 2500, 0, 2500],
      [`JV-${journalId}`, 'journal', 0, 500, 2000],
    ],
  );
  assert.equal(await customerBalance(sql, buyer.id), 2000);
  // The customer's app: the opening balance as something owed, the adjustment taken off it.
  const app = await accountStatement(sql, buyer.device, today);
  assert.deepEqual([app.outstanding, app.bills[0]!.kind, app.bills[0]!.number, app.payments[0]!.method], [2000, 'adjustment', 'Opening balance', 'adjustment']);

  // Cancelled with a reason: reversed on the day, not deleted.
  await ok(accountant, `/ledger/adjustments/${journalId}/cancel`, { reason: 'Not agreed' });
  assert.match((await refused(accountant, `/ledger/adjustments/${journalId}/cancel`, { reason: 'Again' }, 409)).message, /already cancelled/);
  ledger = await statementOf(accountant, 'customers', buyer.id);
  assert.deepEqual(ledger.lines.at(-1)!.type, 'adjustment_cancelled');
  assert.deepEqual([ledger.lines.at(-1)!.debit, ledger.closing], [500, 2500]);
  assert.equal(await customerBalance(sql, buyer.id), 2500);

  // A settled account can be closed (and leaves the list); one with a balance can't.
  const closing = await send(`/ledger/customers/${buyer.id}/closed`, 'PUT', { closed: true }, accountant);
  assert.equal(closing.status, 409);
  assert.match(((await closing.json()) as { error: { message: string } }).error.message, /₹2,500 Dr. Settle it/);
  await ok(accountant, '/ledger/adjustments', { ...opening, key: key(), kind: 'journal', side: 'credit', amount: 2500, date: today, note: 'Written off' });
  await ok(accountant, `/ledger/customers/${buyer.id}/closed`, { closed: true }, 'PUT');
  const list = await ok<{ id: number }[]>(accountant, '/ledger/accounts?party=customer', undefined, 'GET');
  assert.equal(list.some((account) => account.id === buyer.id), false);
  const all = await ok<{ id: number; closed: boolean }[]>(accountant, '/ledger/accounts?party=customer&closed=1', undefined, 'GET');
  assert.equal(all.find((account) => account.id === buyer.id)!.closed, true);
  assert.match((await refused(accountant, `/ledger/customers/${buyer.id}/receipts`, { key: key(), amount: 10, method: 'cash', paidOn: today }, 409)).message, /account is closed/);
});

test('supplier ledger: opening balance, bills received, payments oldest first then on account, credit notes, refunds, cancellations — equal to Purchases’ outstanding', { skip }, async () => {
  const owner = await staff('owner');
  const supplier = await ok<{ id: number }>(owner, '/suppliers', { name: 'Ledger Glass Works', openingBalance: 1000, paymentDays: 30 });
  const purchase = async (total: number, billDate: string, status = 'received') => {
    const [row] = await sql`
      insert into purchases (number, supplier_id, supplier_invoice, bill_date, status, total, created_by, received_by, received_at)
      values (${`PUR-${++next}`}, ${supplier.id}, ${`SI-${next}`}, ${billDate}, ${status}, ${total}, 'Asha', 'Asha', now()) returning id, number`;
    return { id: row!.id as number, number: row!.number as string };
  };
  const old = await purchase(5000, daysAgo(40));
  const recent = await purchase(3000, daysAgo(5));
  const undone = await purchase(2000, daysAgo(3));
  await sql`update purchases set status = 'cancelled', cancelled_by = 'Asha', cancelled_at = now() where id = ${undone.id}`;
  // Goods sent back: credit note ₹400 set against what the shop owes; another credit note of ₹100 refunded in money.
  await sql`
    insert into supplier_returns (number, supplier_id, purchase_id, return_date, reason, status, credit_note_number, credit_note_date, credit_note_amount, settlement, created_by)
    values (${`SR-${++next}`}, ${supplier.id}, ${old.id}, ${today}, 'damaged', 'credited', 'CN-9', ${today}, 400, 'adjust', 'Asha')`;
  await sql`
    insert into supplier_returns (number, supplier_id, purchase_id, return_date, reason, status, credit_note_amount, settlement, refund_amount, refund_method, refunded_on, created_by)
    values (${`SR-${++next}`}, ${supplier.id}, ${old.id}, ${today}, 'damaged', 'settled', 100, 'refund', 100, 'upi', ${today}, 'Asha')`;

  // ₹5,500 paid: the old bill in full, ₹500 of the recent one.
  const paid = await ok<{ vouchers: string[]; allocations: { purchaseId: number | null; amount: number }[] }>(owner, `/ledger/suppliers/${supplier.id}/payments`, { key: key(), amount: 5500, method: 'bank', paidOn: today, reference: 'NEFT 31' });
  assert.deepEqual(
    paid.allocations.map((allocation) => [allocation.purchaseId, allocation.amount]),
    [
      [old.id, 5000],
      [recent.id, 500],
    ],
  );
  // Beyond the bills: the rest on account.
  const advance = await ok<{ allocations: { purchaseId: number | null; amount: number }[] }>(owner, `/ledger/suppliers/${supplier.id}/payments`, { key: key(), amount: 3000, method: 'cash', paidOn: today, confirmDuplicate: true });
  assert.deepEqual(
    advance.allocations.map((allocation) => [allocation.purchaseId, allocation.amount]),
    [
      [recent.id, 2500],
      [null, 500],
    ],
  );

  const ledger = await statementOf(owner, 'suppliers', supplier.id);
  // 1,000 + 5,000 + 3,000 + 2,000 − 2,000 (cancelled) − 8,500 paid − 500 credit notes + 100 refunded = 100 the shop owes.
  assert.equal(ledger.account.balance, 100);
  assert.deepEqual(
    ledger.lines.filter((line) => line.voucher === undone.number).map((line) => [line.type, line.debit, line.credit]),
    [
      ['purchase', 0, 2000],
      ['purchase_cancelled', 2000, 0],
    ],
  );
  const suppliers = await ok<{ id: number; outstanding: number }[]>(owner, '/suppliers', undefined, 'GET');
  assert.equal(suppliers.find((row) => row.id === supplier.id)!.outstanding, 100);

  // A payment cancelled: its reversal, and Purchases agrees.
  await ok(owner, '/ledger/payments/cancel', { voucher: paid.vouchers[1]!, reason: 'Paid from the wrong account' });
  const after = await statementOf(owner, 'suppliers', supplier.id);
  assert.equal(after.account.balance, 600);
  assert.equal((await ok<{ id: number; outstanding: number }[]>(owner, '/suppliers', undefined, 'GET')).find((row) => row.id === supplier.id)!.outstanding, 600);
  // A journal credit (more owed) counts in Purchases too.
  await ok(owner, '/ledger/adjustments', { key: key(), party: 'supplier', partyId: supplier.id, kind: 'journal', side: 'credit', amount: 50, date: today, note: 'Freight they paid for us' });
  assert.equal((await ok<{ id: number; outstanding: number }[]>(owner, '/suppliers', undefined, 'GET')).find((row) => row.id === supplier.id)!.outstanding, 650);
  // Its opening balance lives on the supplier record, so a second one in the Ledger is refused.
  assert.match(
    (await refused(owner, '/ledger/adjustments', { key: key(), party: 'supplier', partyId: supplier.id, kind: 'opening', side: 'credit', amount: 10, date: today, note: 'x' }, 409)).message,
    /opening balance of ₹1,000 on their supplier record/,
  );
});

test('ageing: from each bill’s due date, with credit not tied to a bill taken off the oldest first; buckets add up to the balance', () => {
  const asOf = '2026-12-09';
  const row = (ref: string, due: string | null, remaining: number) => ({ party_id: 1, ref, id: ref, kind: 'order' as const, voucher: ref, date: due ?? asOf, due, amount: remaining, remaining, link: null });
  const rows = [row('a', '2026-08-01', 1000), row('b', '2026-10-01', 2000), row('c', '2026-11-20', 3000), row('d', '2026-12-20', 4000), row('e', null, 500)];
  // Balance 9,500 against 10,500 of bills: ₹1,000 of unmatched credit clears the oldest bill.
  const { ageing, items } = age(rows, 9500, asOf);
  assert.deepEqual(ageing, { notDue: 4500, d0_30: 3000, d31_60: 0, d61_90: 2000, d90: 0, overdue: 5000, advance: 0 });
  assert.deepEqual(items.map((item) => item.ref), ['b', 'c', 'd', 'e']);
  // Paid beyond every bill: an advance, nothing owed.
  assert.deepEqual(age(rows, -200, asOf).ageing, { notDue: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90: 0, overdue: 0, advance: 200 });
  // More owed than the bills show: due now.
  assert.equal(age([row('a', '2026-01-01', 100)], 150, asOf).ageing.d0_30, 50);
  assert.equal(age([row('a', '2026-01-01', 100)], 150, asOf).ageing.d90, 100);
  assert.deepEqual(financialYear('2027-03-31'), { from: '2026-04-01', to: '2027-03-31', label: '2026-27' });
  assert.deepEqual(financialYear('2027-04-01').label, '2027-28');
});

test('dashboard and reports: receivable and payable, today’s money, the day book, and payments by day, month and way of paying', { skip }, async () => {
  const owner = await staff('owner');
  const summary = await ok<{ receivable: number; payable: number; receivedToday: number; paidToday: number; topDebtors: { balance: number }[] }>(owner, '/ledger/summary', undefined, 'GET');
  const customers = await ok<{ balance: number }[]>(owner, '/ledger/accounts?party=customer&closed=1', undefined, 'GET');
  const suppliers = await ok<{ balance: number }[]>(owner, '/ledger/accounts?party=supplier', undefined, 'GET');
  const positive = (list: { balance: number }[]) => Math.round(list.filter((account) => account.balance > 0).reduce((total, account) => total + account.balance, 0) * 100) / 100;
  assert.equal(summary.receivable, positive(customers));
  assert.equal(summary.payable, positive(suppliers));
  assert.ok(summary.topDebtors.length > 0 && summary.topDebtors.every((one, index, all) => index === 0 || all[index - 1]!.balance >= one.balance));

  const payments = await ok<{ totals: { received: number; paid: number }; byDay: { key: string; received: number; paid: number }[]; byMonth: unknown[]; byMethod: unknown[] }>(owner, `/ledger/reports/payments?from=${today}&to=${today}`, undefined, 'GET');
  assert.equal(payments.totals.received, summary.receivedToday);
  assert.equal(payments.totals.paid, summary.paidToday);
  assert.deepEqual(payments.byDay.map((day) => day.key), [today]);
  const journal = await ok<{ entries: { debit: number; credit: number; party: string }[] }>(owner, `/ledger/reports/journal?from=${today}&to=${today}`, undefined, 'GET');
  assert.ok(journal.entries.some((entry) => entry.party === 'customer') && journal.entries.some((entry) => entry.party === 'supplier'));
  assert.equal((await send(`/ledger/reports/journal?from=${today}&to=${daysAgo(3)}`, 'GET', undefined, owner)).status, 400);

  // Settings: a note printed on statements and the period statements open with.
  const settings = await ok<{ ledgerStatementNote: string; ledgerDefaultPeriod: string }>(owner, '/ledger/settings', { ledgerStatementNote: 'Please pay by the due date.', ledgerDefaultPeriod: 'month' }, 'PUT');
  assert.deepEqual(settings, { ledgerStatementNote: 'Please pay by the due date.', ledgerDefaultPeriod: 'month' });
});
