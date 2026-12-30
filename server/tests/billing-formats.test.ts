import assert from 'node:assert/strict';
import { test } from 'node:test';

import type postgres from 'postgres';

import { createApp } from '../src/app.ts';
import { appRoutes } from '../src/app-users.ts';
import { billingRoutes } from '../src/billing.ts';
import { customerRoutes } from '../src/customers.ts';
import { estimateDocument, invoiceDocument } from '../src/documents.ts';
import { formatRoutes, type Format } from '../src/formats.ts';
import { GST_STATES, computeInvoice, financialYear, gstRoutes } from '../src/gst.ts';
import { importSeed } from '../src/import-data.ts';
import { documentHtml } from '../src/invoice-html.ts';
import { ledgerRoutes } from '../src/ledger.ts';
import { migrate } from '../src/migrate.ts';
import { orderAdminRoutes } from '../src/orders.ts';
import { adminRoutes, issuePasswordLink } from '../src/staff.ts';
import { seed } from './seed-fixture.ts';
import { needsDatabase as skip, testDatabase } from './test-db.ts';

const ORIGIN = 'https://admin.example.com';
const PASSWORD = 'correct horse battery';
let app: ReturnType<typeof createApp>;
let sql: postgres.Sql;
let next = 0;
const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const year = financialYear(today);

testDatabase('billing_formats', async (client) => {
  sql = client;
  await migrate(sql);
  await importSeed(sql, seed);
  await sql`
    update gst_settings set legal_name = 'Vimalnath Sales Corporation', gstin = '27ANRPB6999H2Z7', address = '515, Raviwar Peth New Tambat Lane, Nashik',
      pincode = '422001', invoice_prefix = 'VSC', bank_name = 'AXIS BANK 2776', bank_account = '923020036942776', bank_branch_ifsc = 'R K CIRCLE NASHIK & UTIB0002993',
      jurisdiction = 'SUBJECT TO NASHIK JURISDICTION'`;
  await sql`insert into stock_items (product_id, option_label, hsn, gst_rate, unit, quantity, selling_price) values ('p1', 'SSS', '83021090', 18, 'pcs', 50, 1500)`;
  app = createApp({ adminOrigin: ORIGIN, production: false, trustProxy: true, checkDatabase: async () => 1, requestsPerMinute: 100000 });
  const admin = adminRoutes(sql, { adminOrigin: ORIGIN, production: false, trustProxy: true });
  admin.route('/orders', orderAdminRoutes(sql));
  admin.route('/customers', customerRoutes(sql));
  admin.route('/gst', gstRoutes(sql));
  admin.route('/billing/formats', formatRoutes(sql));
  admin.route('/billing', billingRoutes(sql));
  admin.route('/ledger', ledgerRoutes(sql));
  app.route('/v1/admin', admin);
  app.route('/v1/app', appRoutes(sql));
});

const send = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
  app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1', ...headers } });

async function staff(role: 'owner' | 'sales' | 'accountant') {
  const email = `${role}${++next}@example.com`;
  const [row] = await sql`insert into staff_users (name, email, role) values (${`${role} ${next}`}, ${email}, ${role}) returning id`;
  const token = new URL(await issuePasswordLink(sql, row!.id, ORIGIN)).searchParams.get('token');
  await send('/v1/admin/auth/set-password', 'POST', { token, password: PASSWORD });
  const res = await send('/v1/admin/auth/sign-in', 'POST', { email, password: PASSWORD });
  return { Cookie: res.headers.get('set-cookie')!.split(';')[0]! };
}

async function ok<T = Record<string, unknown>>(headers: Record<string, string>, path: string, body?: unknown, method = 'POST'): Promise<T> {
  const res = await send(path, method, body, headers);
  const answer = (await res.json()) as T & { error?: { message: string } };
  assert.ok(res.ok, `${method} ${path}: ${res.status} ${answer.error?.message}`);
  return answer;
}
async function refused(headers: Record<string, string>, path: string, body: unknown, status: number, method = 'POST') {
  const res = await send(path, method, body, headers);
  assert.equal(res.status, status, `${method} ${path} should be refused with ${status}`);
  return ((await res.json()) as { error: { message: string; field?: string } }).error;
}

/** A customer who signs up in the app with their shop's GSTIN, and places an order of the handle in SSS. */
async function appCustomer() {
  const phone = `94${String(++next).padStart(8, '0')}`;
  const res = await send('/v1/app/register', 'POST', {
    name: 'Sunil Kadam',
    phone,
    password: 'phone password',
    business: 'Sadguru Industries',
    gstin: '27BANPK3582R1ZR',
    addressLine: 'Sr No.459, Jakori Road',
    area: 'Shinde MIDC',
    city: 'Nashik',
    state: 'Maharashtra',
    pincode: '422102',
  });
  assert.equal(res.status, 201, await res.clone().text());
  const { token } = (await res.json()) as { token: string };
  return { Authorization: `Bearer ${token}` };
}
async function placeOrder(auth: Record<string, string>, qty: number) {
  const eventId = `event-${++next}`;
  const res = await send('/v1/app/orders', 'POST', { eventId, order: { id: `order-${eventId}`, createdAt: new Date().toISOString(), customer: 'Sadguru Industries', phone: '', notes: '', lines: [{ productId: 'p1', code: 'TGH-55', name: 'H Type Handle', option: 'SSS', qty, mrp: 1500 }] } }, auth);
  assert.ok(res.status < 300, await res.clone().text());
  const [row] = await sql`select id, number from orders where client_event_id = ${eventId}`;
  return { id: row!.id as number, number: row!.number as string };
}
type AppOrder = { id: string; number: string; billing?: { bill: number; paid: number; due?: string; receivedConfirmedAt?: string; invoice?: { id: string; number: string; total: number }; estimate?: { id: string; number: string; status: string; total: number } } };
const appOrders = async (auth: Record<string, string>) => ((await (await send('/v1/app/orders', 'GET', undefined, auth)).json()) as { orders: AppOrder[] }).orders;

type Quote = { id: string; number: string; status: string; version: number; total: number; kind: string; orderId: string; invoiceId?: string; items: { qty: number; rate: number; discountPct: number; lineType: string; description: string }[] };
type Invoice = { id: string; number?: string; status: string; total: number; taxable: number; cgst: number; sgst: number; igst: number; quotationId?: string; quotationNumber?: string; items: { qty: number; rate: number; discountPct: number; lineType: string; amount: number }[] };

test('billing formats: the six the shop starts with, defaults per kind; make, rename, copy, default, delete only what nothing uses', { skip }, async () => {
  const owner = await staff('owner');
  const sales = await staff('sales');
  const list = async () => (await ok<{ formats: Format[] }>(owner, '/v1/admin/billing/formats', undefined, 'GET')).formats;
  const start = await list();
  assert.deepEqual(start.map((format) => format.name).sort(), ['Delivery Challan', 'Estimate / Proforma Invoice', 'Retail Invoice', 'Standard Tax Invoice', 'Vimalnath Original Invoice', 'Wholesale Invoice']);
  const defaults = Object.fromEntries(start.filter((format) => format.isDefault).map((format) => [format.document, format.name]));
  assert.deepEqual(defaults, { invoice: 'Vimalnath Original Invoice', estimate: 'Estimate / Proforma Invoice', challan: 'Delivery Challan' });
  // A challan never prints prices, whatever its saved options say.
  assert.equal(start.find((format) => format.name === 'Delivery Challan')!.options.prices, false);

  const body = { name: 'Custom Invoice', document: 'invoice', layout: 'classic', paperSize: 'A4', heading: '', themeColor: '#123456', logo: null, signature: null, footer: 'Thank you for your business.', declaration: '', terms: '', options: { ...start[0]!.options, references: 'filled', discountAmountColumn: true } };
  await refused(sales, '/v1/admin/billing/formats', body, 403);
  // An estimate or challan can't be headed as a tax invoice, nor an invoice as an estimate.
  assert.match((await refused(owner, '/v1/admin/billing/formats', { ...body, document: 'estimate', heading: 'Tax Invoice' }, 400)).message, /only a posted bill is a tax invoice/);
  assert.equal((await refused(owner, '/v1/admin/billing/formats', { ...body, heading: 'PROFORMA INVOICE' }, 400)).field, 'heading');
  const made = await ok<{ formats: Format[]; id: string }>(owner, '/v1/admin/billing/formats', body);
  assert.equal(made.formats.find((format) => format.id === made.id)!.options.discountAmountColumn, true);
  await refused(owner, '/v1/admin/billing/formats', body, 409);

  // A copy leaves the original as it was; renaming the copy changes only it.
  const copy = await ok<{ formats: Format[]; id: string }>(owner, `/v1/admin/billing/formats/${made.id}/duplicate`);
  assert.equal(copy.formats.find((format) => format.id === copy.id)!.name, 'Custom Invoice (copy)');
  await ok(owner, `/v1/admin/billing/formats/${copy.id}`, { ...body, name: 'Site Invoice', footer: 'Site copy' }, 'PUT');
  const after = await list();
  assert.equal(after.find((format) => format.id === made.id)!.footer, 'Thank you for your business.');
  assert.equal(after.find((format) => format.id === copy.id)!.name, 'Site Invoice');
  await refused(owner, `/v1/admin/billing/formats/${copy.id}`, { ...body, name: 'retail invoice' }, 409, 'PUT');

  // One default per kind of document.
  await ok(owner, `/v1/admin/billing/formats/${made.id}/default`);
  const switched = (await list()).filter((format) => format.document === 'invoice' && format.isDefault);
  assert.deepEqual(switched.map((format) => format.name), ['Custom Invoice']);
  assert.match((await refused(owner, `/v1/admin/billing/formats/${made.id}`, undefined, 409, 'DELETE')).message, /default/);
  const original = after.find((format) => format.name === 'Vimalnath Original Invoice')!;
  assert.match((await refused(owner, `/v1/admin/billing/formats/${original.id}`, undefined, 409, 'DELETE')).message, /started with/);
  // A format a bill uses stays; an unused one goes.
  const bill = await ok<{ invoices: Invoice[] }>(owner, '/v1/admin/billing/invoices', { invoiceDate: today, customerName: 'Walk-in', templateId: Number(copy.id), items: [{ description: 'Glass cutting', hsn: '9954', qty: 1, unit: 'pcs', rate: 100, gstRate: 18 }] });
  assert.match((await refused(owner, `/v1/admin/billing/formats/${copy.id}`, undefined, 409, 'DELETE')).message, /used by 1 bill/);
  await ok(owner, `/v1/admin/billing/invoices/${bill.invoices[0]!.id}`, undefined, 'DELETE');
  await ok(owner, `/v1/admin/billing/formats/${copy.id}`, undefined, 'DELETE');
  assert.equal((await list()).some((format) => format.id === copy.id), false);
  await ok(owner, `/v1/admin/billing/formats/${original.id}/default`);

  // A customer's own format must be an invoice format.
  const [customer] = await sql`insert into customers (name) values ('Format Customer') returning id`;
  const estimateFormat = after.find((format) => format.document === 'estimate')!;
  assert.equal((await refused(owner, `/v1/admin/customers/${customer!.id}`, { invoiceTemplateId: Number(estimateFormat.id) }, 400, 'PATCH')).field, 'invoiceTemplateId');
  await ok(owner, `/v1/admin/customers/${customer!.id}`, { invoiceTemplateId: Number(made.id) }, 'PATCH');
  const [saved] = await sql`select invoice_template_id from customers where id = ${customer!.id}`;
  assert.equal(String(saved!.invoice_template_id), made.id);
});

test('the shop’s invoice VSC-26-27-412 prints with the same figures, words, HSN summary and balances', { skip }, () => {
  const lines = computeInvoice(
    [
      { description: 'TAP-45-02-3MTR-MILL', hsn: '76042100', qty: 10, unit: 'pcs', rate: 2245, discountPct: 47, gstRate: 18 },
      { description: 'TAP-45-03-3MTR-MILL', hsn: '76042100', qty: 10, unit: 'pcs', rate: 840, discountPct: 47, gstRate: 18 },
      { description: 'DCR-16X45 STICKING DIVIDER BM -3MTR(F)', detail: 'STICON PROFILE', hsn: '76042990', qty: 11, unit: 'pcs', rate: 720, discountPct: 0, gstRate: 18 },
    ],
    false,
  );
  assert.deepEqual([lines.taxable, lines.cgst, lines.sgst, lines.roundOff, lines.total], [24270.5, 2184.35, 2184.35, -0.2, 28639]);
  const html = documentHtml(
    'invoice',
    {
      number: 'VSC-26-27-412',
      date: '2026-11-05',
      status: 'posted',
      customerName: 'Sadguru Industries',
      customerGstin: '27BANPK3582R1ZR',
      placeOfSupply: 'Maharashtra',
      posCode: '27',
      interstate: false,
      sellerGstin: '27ANRPB6999H2Z7',
      taxable: lines.taxable,
      cgst: lines.cgst,
      sgst: lines.sgst,
      igst: lines.igst,
      roundOff: lines.roundOff,
      total: lines.total,
      previousBalance: 25543,
      details: { reference: '0059 dt. 5-Nov-26', dispatchDocNo: '7' },
      items: lines.lines,
    },
    { legalName: 'VIMALNATH SALES CORPORATION', tradeName: '', gstin: '27ANRPB6999H2Z7', address: 'Nashik', pincode: '422001', phone: '8698837333', email: '', registrationType: 'regular', bankName: 'AXIS BANK 2776', bankAccount: '923020036942776', bankBranchIfsc: 'R K CIRCLE NASHIK & UTIB0002993', declaration: 'We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.', terms: '', jurisdiction: 'SUBJECT TO NASHIK JURISDICTION' },
    { format: null, units: new Map([['pcs', 'NOS']]), states: GST_STATES },
  );
  for (const text of [
    'TAX INVOICE',
    'VSC-26-27-412',
    '5-Nov-26',
    '11,898.50',
    '4,452.00',
    '7,920.00',
    '24,270.50',
    'CGST @9%',
    'SGST @9%',
    '2,184.35',
    '(-)0.20',
    '₹ 28,639.00',
    '31 NOS',
    'INR Twenty Eight Thousand Six Hundred Thirty Nine Only',
    '25,543.00 Dr',
    '54,182.00 Dr',
    '16,350.50',
    '1,471.55',
    '2,943.10',
    '4,368.70',
    'INR Four Thousand Three Hundred Sixty Eight and Seventy paise Only',
    'AXIS BANK 2776',
    'SUBJECT TO NASHIK JURISDICTION',
    'This is a Computer Generated Invoice',
    'Maharashtra, Code : 27',
  ])
    assert.ok(html.includes(text), `the invoice should print ${text}`);
  // The table header repeats on every page of a long invoice.
  assert.match(html, /\.lines thead \{ display: table-header-group; \}/);
});

test('order to tax invoice: estimate with discounts and delivery charge, sent and approved, delivered into the numbered invoice the app shows; paid; no duplicates', { skip }, async () => {
  const owner = await staff('owner');
  const sales = await staff('sales');
  const auth = await appCustomer();
  const order = await placeOrder(auth, 2);

  // 1–2. The order is in the app and the admin; the shop accepts it.
  assert.equal((await appOrders(auth)).find((one) => one.number === order.number)?.billing?.invoice, undefined);
  await ok(owner, '/v1/admin/orders/status', { ids: [order.id], status: 'confirmed' });

  // 4. An estimate from the order, in its own series, priced at MRP with HSN and GST from Stock.
  const made = (await ok<{ quotations: Quote[] }>(sales, '/v1/admin/billing/estimates', { orderId: order.id })).quotations[0]!;
  assert.equal(made.number, `EST-${year}-1`);
  assert.equal(made.kind, 'estimate');
  assert.equal(made.status, 'draft');
  assert.deepEqual(made.items.map((item) => [item.qty, item.rate]), [[2, 1500]]);
  await refused(sales, '/v1/admin/billing/estimates', { orderId: order.id }, 409);

  // 5. Staff give 10% and add delivery; the figures are worked out on the server.
  const [estimate] = await sql`select * from quotations where id = ${made.id}`;
  const edited = (
    await ok<{ quotations: Quote[] }>(
      sales,
      `/v1/admin/billing/quotations/${made.id}`,
      {
        version: made.version,
        invoiceDate: today,
        validUntil: null,
        customerName: estimate!.customer_name,
        customerGstin: estimate!.customer_gstin,
        billingAddress: estimate!.billing_address,
        placeOfSupply: estimate!.place_of_supply,
        customerId: estimate!.customer_id,
        details: { ...estimate!.details, dispatchedThrough: 'Shop tempo' },
        items: [
          { productId: 'p1', option: 'SSS', description: 'TGH-55-S', detail: 'H Type Handle · SSS', hsn: '83021090', qty: 2, unit: 'pcs', rate: 1500, discountPct: 10, gstRate: 18 },
          { description: 'Delivery charges', hsn: '9965', qty: 1, unit: 'pcs', rate: 200, lineType: 'charge', gstRate: 18 },
        ],
      },
      'PUT',
    )
  ).quotations[0]!;
  // (2 × 1,500 less 10% = 2,700) + 200 = 2,900 taxable; 18% = 522; 3,422.
  assert.equal(edited.total, 3422);

  // The app sees nothing until it is sent; then the estimate, never headed as a tax invoice.
  assert.equal((await send(`/v1/app/documents/estimate/${made.id}`, 'GET', undefined, auth)).status, 404);
  await ok(sales, `/v1/admin/billing/quotations/${made.id}/status`, { to: 'sent', version: edited.version });
  const shown = (await appOrders(auth)).find((one) => one.number === order.number)!;
  assert.deepEqual([shown.billing?.estimate?.number, shown.billing?.estimate?.status, shown.billing?.estimate?.total], [made.number, 'sent', 3422]);
  const estimatePage = (await (await send(`/v1/app/documents/estimate/${made.id}`, 'GET', undefined, auth)).json()) as { html: string; fileName: string };
  assert.ok(estimatePage.html.includes('<h1>ESTIMATE</h1>'));
  assert.ok(!estimatePage.html.includes('TAX INVOICE'));
  assert.match(estimatePage.fileName, /^Estimate EST-/);
  const [notice] = await sql`select title from notifications where event = 'estimate_sent' order by id desc limit 1`;
  assert.equal(notice?.title, `Estimate for order ${order.number}`);
  // Not approved yet: it can't become the invoice.
  const sent = (await ok<{ quotations: Quote[] }>(owner, '/v1/admin/billing/quotations', undefined, 'GET')) as unknown as Quote[];
  assert.match((await refused(sales, `/v1/admin/billing/quotations/${made.id}/convert`, { version: sent.find((one) => one.id === made.id)!.version }, 409)).message, /Approve/);
  await ok(sales, `/v1/admin/billing/quotations/${made.id}/status`, { to: 'accepted', version: sent.find((one) => one.id === made.id)!.version });

  // 3. The customer wants one more handle: the office changes the quantity going out before delivery.
  const stockBefore = ((await sql`select quantity::float8 as q from stock_items where product_id = 'p1' and option_label = 'SSS'`)[0]!.q) as number;
  const accountant = await staff('accountant');
  await refused(accountant, `/v1/admin/orders/${order.id}/lines/0/qty`, { qty: 3 }, 403, 'PUT');
  assert.match((await refused(sales, `/v1/admin/orders/${order.id}/lines/0/qty`, { qty: 0 }, 400, 'PUT')).message, /cancel the order/);
  await refused(sales, `/v1/admin/orders/${order.id}/lines/7/qty`, { qty: 3 }, 404, 'PUT');
  const changed = (await ok<{ orders: { total: number; lines: { qty: number }[] }[] }>(sales, `/v1/admin/orders/${order.id}/lines/0/qty`, { qty: 3 }, 'PUT')).orders[0]!;
  assert.deepEqual([changed.lines[0]!.qty, changed.total], [3, 4500]);
  const [updated] = await sql`select title, message from notifications where event = 'order_updated' order by id desc limit 1`;
  assert.match(updated!.message as string, /₹4,500/);
  // 6–7. Delivered: the estimate becomes the numbered tax invoice, posted, linked both ways; 3 leave stock.
  await ok(owner, '/v1/admin/orders/status', { ids: [order.id], status: 'delivered' });
  const stockAfter = ((await sql`select quantity::float8 as q from stock_items where product_id = 'p1' and option_label = 'SSS'`)[0]!.q) as number;
  assert.equal(stockBefore - stockAfter, 3);
  assert.match((await refused(sales, `/v1/admin/orders/${order.id}/lines/0/qty`, { qty: 2 }, 409, 'PUT')).message, /delivered/);
  const [invoice] = (await ok<Invoice[]>(owner, `/v1/admin/gst/invoices?orderId=${order.id}`, undefined, 'GET')) as unknown as Invoice[];
  assert.equal(invoice!.status, 'posted');
  assert.equal(invoice!.number, `VSC-${year}-1`);
  assert.equal(invoice!.quotationId, made.id);
  assert.deepEqual(invoice!.items.map((item) => [item.lineType, item.qty, item.rate, item.discountPct]), [['goods', 3, 1500, 10], ['charge', 1, 200, 0]]);
  // (3 × 1,500 less 10% = 4,050) + 200 = 4,250; CGST 382.50 + SGST 382.50; 5,015.
  assert.deepEqual([invoice!.taxable, invoice!.cgst, invoice!.sgst, invoice!.igst, invoice!.total], [4250, 382.5, 382.5, 0, 5015]);
  const [kept] = await sql`select status, invoice_id, total::float8 as total from quotations where id = ${made.id}`;
  assert.deepEqual([kept!.status, String(kept!.invoice_id), kept!.total], ['converted', invoice!.id, 3422]);

  // 8–10. The app shows the same invoice, and its PDF is that invoice's page.
  const delivered = (await appOrders(auth)).find((one) => one.number === order.number)!;
  assert.deepEqual([delivered.billing?.invoice?.number, delivered.billing?.invoice?.total, delivered.billing?.bill], [invoice!.number, 5015, 5015]);
  const page = (await (await send(`/v1/app/documents/invoice/${invoice!.id}`, 'GET', undefined, auth)).json()) as { html: string; number: string; total: number; fileName: string };
  assert.equal(page.total, invoice!.total);
  for (const text of ['<h1>TAX INVOICE</h1>', invoice!.number!, '₹ 5,015.00', 'Delivery charges', 'Shop tempo', `Estimate ${made.number}`, 'INR Five Thousand Fifteen Only'])
    assert.ok(page.html.includes(text), `the app's invoice should print ${text}`);
  assert.equal(page.fileName, `Tax Invoice ${invoice!.number}.pdf`);
  assert.equal(page.html, (await invoiceDocument(sql, Number(invoice!.id))).html);
  // Another customer's phone can't open it.
  assert.equal((await send(`/v1/app/documents/invoice/${invoice!.id}`, 'GET', undefined, await appCustomer())).status, 404);

  // 9. The same invoice is in the admin's Billing list, with the same number and figures.
  type Listed = Invoice & { source?: string; paid?: number; orderNumber?: string };
  const listed = () => ok<Listed[]>(owner, '/v1/admin/billing/invoices', undefined, 'GET') as unknown as Promise<Listed[]>;
  const inBilling = (await listed()).find((one) => one.id === invoice!.id)!;
  assert.deepEqual([inBilling.number, inBilling.total, inBilling.source, inBilling.orderNumber, inBilling.paid], [invoice!.number, 5015, 'order', order.number, 0]);

  // 13. Printed in another format (the Wholesale one, with its discount column): the customer's PDF follows, figures unchanged.
  const formats = (await ok<{ formats: Format[] }>(owner, '/v1/admin/billing/formats', undefined, 'GET')).formats;
  const wholesale = formats.find((one) => one.name === 'Wholesale Invoice')!;
  await ok(sales, `/v1/admin/billing/invoices/${invoice!.id}/format`, { templateId: Number(wholesale.id) });
  const reformatted = (await (await send(`/v1/app/documents/invoice/${invoice!.id}`, 'GET', undefined, auth)).json()) as { html: string; total: number };
  assert.ok(reformatted.html.includes('Disc. Amt'));
  assert.ok(reformatted.html.includes('₹ 5,015.00'));
  assert.equal(reformatted.total, 5015);

  // 19. No second invoice for the order, and the estimate doesn't convert twice.
  await refused(owner, '/v1/admin/gst/invoices', { orderId: order.id }, 409);
  const converted = ((await ok(owner, '/v1/admin/billing/quotations', undefined, 'GET')) as unknown as Quote[]).find((one) => one.id === made.id)!;
  assert.match((await refused(sales, `/v1/admin/billing/quotations/${made.id}/convert`, { version: converted.version }, 409)).message, /already the order’s invoice/);

  // 14–17. A part payment, then the rest: the app, the Billing list and the customer's ledger follow.
  const [{ customer_id: customerId }] = (await sql`select d.customer_id from orders o join app_devices d on d.id = o.device_id where o.id = ${order.id}`) as unknown as [{ customer_id: number }];
  type Statement = { closing: number; lines: { voucher: string; debit: number; credit: number; balance: number }[] };
  const ledger = () => ok<Statement>(owner, `/v1/admin/ledger/customers/${customerId}/statement?from=2000-01-01`, undefined, 'GET');
  // 15. Posting the invoice put the bill on the customer's ledger as a debit.
  let statement = await ledger();
  assert.equal(statement.closing, 5015);
  assert.ok(statement.lines.some((line) => line.debit === 5015));
  await ok(owner, '/v1/admin/orders/payments', { payments: [{ orderId: order.id, amount: 2000, method: 'upi', paidOn: today }] });
  let billing = (await appOrders(auth)).find((one) => one.number === order.number)!.billing!;
  assert.deepEqual([billing.bill, billing.paid], [5015, 2000]);
  // On credit: due the credit period (30 days) after delivery.
  assert.equal(billing.due, new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10));
  assert.equal((await listed()).find((one) => one.id === invoice!.id)!.paid, 2000);
  statement = await ledger();
  assert.equal(statement.closing, 3015);
  assert.ok(statement.lines.some((line) => line.credit === 2000));
  await ok(owner, '/v1/admin/orders/payments', { payments: [{ orderId: order.id, amount: 3015, method: 'cash', paidOn: today }] });
  billing = (await appOrders(auth)).find((one) => one.number === order.number)!.billing!;
  assert.equal(billing.paid, billing.bill);
  // 17. Paid in full: the Billing list shows it paid (its Paid badge is paid = total), and the ledger is settled.
  assert.equal((await listed()).find((one) => one.id === invoice!.id)!.paid, 5015);
  assert.equal((await ledger()).closing, 0);

  // The customer confirms they received it, once.
  const appOrder = (await appOrders(auth)).find((one) => one.number === order.number)!;
  const first = (await (await send(`/v1/app/orders/${appOrder.id}/received`, 'POST', {}, auth)).json()) as { receivedConfirmedAt: string };
  const again = (await (await send(`/v1/app/orders/${appOrder.id}/received`, 'POST', {}, auth)).json()) as { receivedConfirmedAt: string };
  assert.equal(first.receivedConfirmedAt, again.receivedConfirmedAt);
  const [told] = await sql`select count(*)::int as count from notifications where event = 'order_received_confirmed'`;
  assert.ok(told!.count >= 1);

  // 20. Cancelled with a reason, it keeps its number; invoicing the order again starts from the same approved estimate.
  await ok(owner, `/v1/admin/gst/invoices/${invoice!.id}/cancel`, { reason: 'Wrong buyer GSTIN' });
  const redo = (await ok<{ invoices: Invoice[] }>(owner, '/v1/admin/gst/invoices', { orderId: order.id })).invoices[0]!;
  assert.equal(redo.quotationId, made.id);
  assert.deepEqual(redo.items.map((item) => [item.qty, item.discountPct]), [[3, 10], [1, 0]]);
  const [events] = await sql`select count(*)::int as count from invoice_events where kind = 'converted' and note = ${`From estimate ${made.number}`}`;
  assert.equal(events!.count, 2);
  // Deleting that draft leaves the estimate approved, ready again.
  await ok(owner, `/v1/admin/gst/invoices/${redo.id}`, undefined, 'DELETE');
  const [back] = await sql`select status, invoice_id from quotations where id = ${made.id}`;
  assert.deepEqual([back!.status, back!.invoice_id], ['accepted', null]);

  // 11. The draft is made again and changed before posting (5% instead of 10%); posting gives it the next number, never
  // the cancelled one's, and the order's bill follows it.
  type Line = Invoice['items'][number] & Record<string, unknown>;
  const draft = (await ok<{ invoices: (Invoice & Record<string, unknown>)[] }>(owner, '/v1/admin/gst/invoices', { orderId: order.id })).invoices[0]!;
  const edited2 = (
    await ok<{ invoices: Invoice[] }>(
      owner,
      `/v1/admin/gst/invoices/${draft.id}`,
      {
        invoiceDate: today,
        customerName: draft.customerName,
        customerGstin: draft.customerGstin ?? '',
        billingAddress: draft.billingAddress ?? '',
        placeOfSupply: draft.placeOfSupply ?? '',
        details: draft.details ?? {},
        items: (draft.items as Line[]).map((line) => ({ ...line, discountPct: line.lineType === 'goods' ? 5 : 0 })),
      },
      'PUT',
    )
  ).invoices[0]!;
  // (3 × 1,500 less 5% = 4,275) + 200 = 4,475; GST 805.50; 5,280.50 rounded to 5,281.
  assert.deepEqual([edited2.taxable, edited2.cgst + edited2.sgst, edited2.total], [4475, 805.5, 5281]);
  const reposted = (await ok<{ invoices: Invoice[] }>(owner, `/v1/admin/gst/invoices/${draft.id}/post`)).invoices[0]!;
  assert.equal(reposted.number, `VSC-${year}-2`);
  billing = (await appOrders(auth)).find((one) => one.number === order.number)!.billing!;
  assert.deepEqual([billing.invoice?.number, billing.bill, billing.paid], [reposted.number, 5281, 5015]);

  // The audit trail: the cancelled invoice keeps its number, who cancelled it and why; each estimate step is in the
  // activity log, and the format change and conversions in the invoices' history.
  const [cancelled] = await sql`select number, status, cancelled_by, cancel_reason from sales_invoices where id = ${invoice!.id}`;
  assert.deepEqual([cancelled!.number, cancelled!.status, cancelled!.cancel_reason], [invoice!.number, 'cancelled', 'Wrong buyer GSTIN']);
  assert.ok(cancelled!.cancelled_by);
  const activity = (await sql`select summary from activity_log where summary like ${`%${made.number}%`} order by id`).map((row) => row.summary as string);
  for (const step of [`Made estimate ${made.number}`, `Sent estimate ${made.number}`, `Approved estimate ${made.number}`]) assert.ok(activity.some((line) => line.startsWith(step)), `the activity log should have “${step}”`);
  const history = (await sql`select kind from invoice_events where invoice_id = ${invoice!.id} order by id`).map((row) => row.kind as string);
  assert.deepEqual(history, ['converted', 'format']);
});

test('GST: each line at its own rate, exempt goods, fractional quantities, IGST for another state, and the HSN summary per HSN and rate', { skip }, () => {
  const items = [
    { description: 'Aluminium section', hsn: '76042100', qty: 12.5, unit: 'feet', rate: 85.4, discountPct: 5, gstRate: 18 },
    { description: 'Glass cutting', hsn: '998898', qty: 1, unit: 'pcs', rate: 250, discountPct: 0, gstRate: 12 },
    { description: 'Sample (exempt)', hsn: '49119990', qty: 2, unit: 'pcs', rate: 40, discountPct: 0, gstRate: 0 },
  ];
  // Within the state: CGST and SGST at half of each line's own rate.
  const local = computeInvoice(items, false);
  // 12.5 × 85.40 = 1,067.50 less 5% = 1,014.13 (to the paisa); 250; 80 exempt.
  assert.deepEqual(local.lines.map((line) => line.taxable), [1014.13, 250, 80]);
  assert.deepEqual([local.taxable, local.cgst, local.sgst, local.igst], [1344.13, 106.27, 106.27, 0]);
  assert.equal(local.total, Math.round(1344.13 + 106.27 * 2));
  // Another state: IGST at the full rate, nothing else.
  const away = computeInvoice(items, true);
  assert.deepEqual([away.cgst, away.sgst, away.igst], [0, 0, 212.54]);
  const shop = { legalName: 'Vimalnath Sales Corporation', tradeName: '', gstin: '27ANRPB6999H2Z7', address: 'Nashik', pincode: '', phone: '', email: '', registrationType: 'regular' as const, bankName: '', bankAccount: '', bankBranchIfsc: '', declaration: '', terms: '', jurisdiction: '' };
  const html = documentHtml(
    'invoice',
    { number: 'VSC-26-27-9', date: today, status: 'posted', customerName: 'Bengaluru Builders', customerGstin: '29AABCU9603R1ZM', placeOfSupply: 'Karnataka', posCode: '29', interstate: true, taxable: away.taxable, cgst: 0, sgst: 0, igst: away.igst, roundOff: away.roundOff, total: away.total, items: away.lines },
    shop,
    { format: null, units: new Map([['pcs', 'NOS'], ['feet', 'FT']]), states: GST_STATES },
  );
  for (const text of ['IGST @12%', 'IGST @18%', '12.5 FT', '1,014.13', 'Karnataka, Code : 29', '>IGST</th>']) assert.ok(html.includes(text), `should print ${text}`);
  assert.ok(!html.includes('CGST'), 'an inter-state invoice prints no CGST');
  // The HSN summary has one row per HSN and rate, the exempt one with no tax.
  assert.ok(html.includes('<td>49119990</td><td class="n">80.00</td><td class="n">0%</td><td class="n">0.00</td>'));
});

test('formats on documents: a customer’s own format, the reference boxes it hides, a challan without prices, an estimate format’s heading', { skip }, async () => {
  const owner = await staff('owner');
  const formats = (await ok<{ formats: Format[] }>(owner, '/v1/admin/billing/formats', undefined, 'GET')).formats;
  const retail = formats.find((format) => format.name === 'Retail Invoice')!;
  const [customer] = await sql`insert into customers (name, phone) values ('Retail Buyer', '9822011111') returning id`;
  const posted = async (extra: Record<string, unknown> = {}) => {
    const draft = (await ok<{ invoices: (Invoice & { version: number })[] }>(owner, '/v1/admin/billing/invoices', { invoiceDate: today, customerName: 'Retail Buyer', customerId: customer!.id, details: { dispatchDocNo: 'DD-9' }, items: [{ description: 'Glass cutting', hsn: '9954', qty: 2, unit: 'pcs', rate: 450, gstRate: 18 }], ...extra })).invoices[0]!;
    return (await ok<{ invoices: Invoice[] }>(owner, `/v1/admin/billing/invoices/${draft.id}/finalize`, { version: draft.version })).invoices[0]!;
  };

  const plain = await posted();
  const standard = await invoiceDocument(sql, Number(plain.id));
  assert.ok(standard.html.includes('Dispatch Doc No.'));
  assert.ok(standard.html.includes('Consignee (Ship to)'));

  // The customer's own format: no reference boxes, no consignee.
  await ok(owner, `/v1/admin/customers/${customer!.id}`, { invoiceTemplateId: Number(retail.id) }, 'PATCH');
  const theirs = await invoiceDocument(sql, Number(plain.id));
  assert.ok(!theirs.html.includes('Dispatch Doc No.'));
  assert.ok(!theirs.html.includes('Consignee (Ship to)'));
  assert.ok(theirs.html.includes('size: A5'));
  // A format chosen for the bill wins over the customer's.
  const chosen = await posted({ templateId: Number(formats.find((format) => format.name === 'Wholesale Invoice')!.id) });
  const wholesale = await invoiceDocument(sql, Number(chosen.id));
  assert.ok(wholesale.html.includes('Disc. Amt'));
  assert.ok(wholesale.html.includes('Dispatch Doc No.'));

  // The delivery challan of the same bill: goods and quantities, no prices, tax or amount in words.
  const challan = await invoiceDocument(sql, Number(plain.id), 'challan');
  assert.ok(challan.html.includes('<h1>DELIVERY CHALLAN</h1>'));
  assert.ok(challan.html.includes('2 NOS'));
  for (const text of ['Amount Chargeable', 'CGST', '₹ ', 'Rate</th>']) assert.ok(!challan.html.includes(text), `a challan shouldn't print ${text}`);

  // An estimate format's own heading; a quotation-kind format is never used on an invoice.
  const estimateFormat = formats.find((format) => format.document === 'estimate')!;
  await ok(owner, `/v1/admin/billing/formats/${estimateFormat.id}`, { ...estimateFormat, heading: 'PROFORMA INVOICE' }, 'PUT');
  const quote = (await ok<{ quotations: Quote[] }>(owner, '/v1/admin/billing/quotations', { invoiceDate: today, customerName: 'Retail Buyer', items: [{ description: 'Glass cutting', hsn: '9954', qty: 1, unit: 'pcs', rate: 450, gstRate: 18 }] })).quotations[0]!;
  const proforma = await estimateDocument(sql, Number(quote.id));
  assert.ok(proforma.html.includes('<h1>PROFORMA INVOICE</h1>'));
  assert.equal(proforma.title, 'Proforma Invoice');
  const notOnInvoice = await invoiceDocument(sql, Number(plain.id), 'invoice', Number(estimateFormat.id));
  assert.ok(notOnInvoice.html.includes('<h1>TAX INVOICE</h1>'));

  // A posted bill changes format (a look, never a figure), and its history says so; only an invoice format will do.
  const wholesaleId = Number(formats.find((one) => one.name === 'Wholesale Invoice')!.id);
  assert.equal((await refused(owner, `/v1/admin/billing/invoices/${plain.id}/format`, { templateId: Number(estimateFormat.id) }, 400)).field, 'templateId');
  const changed = (await ok<{ invoices: (Invoice & { templateId?: string })[] }>(owner, `/v1/admin/billing/invoices/${plain.id}/format`, { templateId: wholesaleId })).invoices[0]!;
  assert.equal(changed.templateId, String(wholesaleId));
  assert.equal(changed.total, plain.total);
  const [history] = await sql`select note from invoice_events where invoice_id = ${plain.id} and kind = 'format'`;
  assert.match(history!.note as string, /Wholesale Invoice \(was|Wholesale Invoice/);
  assert.ok((await invoiceDocument(sql, Number(plain.id))).html.includes('Disc. Amt'));
  // A quotation takes only an estimate format; the list filters to one order's estimates.
  assert.equal((await refused(owner, `/v1/admin/billing/quotations/${quote.id}/format`, { templateId: wholesaleId }, 400)).field, 'templateId');
  await ok(owner, `/v1/admin/billing/quotations/${quote.id}/format`, { templateId: Number(estimateFormat.id) });
  assert.deepEqual((await ok<Quote[]>(owner, '/v1/admin/billing/quotations?orderId=999999', undefined, 'GET')) as unknown as Quote[], []);
});

test('a delivered order whose tax invoice couldn’t be posted: the reason, then issued once put right; everyone who bills can print it', { skip }, async () => {
  const owner = await staff('owner');
  const sales = await staff('sales');
  const auth = await appCustomer();
  const order = await placeOrder(auth, 1);
  await ok(owner, '/v1/admin/orders/status', { ids: [order.id], status: 'confirmed' });
  // Not delivered yet: nothing to issue.
  assert.match((await refused(owner, '/v1/admin/gst/invoices/issue', { orderId: order.id }, 409)).message, /isn’t delivered yet/);
  // GST Settings without the shop's GSTIN: the delivery stands, but no tax invoice.
  const [saved] = await sql`select gstin from gst_settings`;
  await sql`update gst_settings set gstin = ''`;
  try {
    await ok(owner, '/v1/admin/orders/status', { ids: [order.id], status: 'delivered' });
    let listed = (await ok(sales, `/v1/admin/billing/invoices?orderId=${order.id}`, undefined, 'GET')) as unknown as Invoice[];
    assert.deepEqual(listed.map((invoice) => invoice.status), ['draft']);
    // Issuing again says exactly what is wrong; Sales can't issue.
    await refused(sales, '/v1/admin/gst/invoices/issue', { orderId: order.id }, 403);
    assert.match((await refused(owner, '/v1/admin/gst/invoices/issue', { orderId: order.id }, 400)).message, /couldn’t be issued: Fill in the shop’s GSTIN/);
    // Put right: issued, numbered, and the one Sales prints.
    await sql`update gst_settings set gstin = ${saved!.gstin}`;
    const issued = (await ok<{ invoices: Invoice[] }>(owner, '/v1/admin/gst/invoices/issue', { orderId: order.id })).invoices.find((invoice) => invoice.status === 'posted')!;
    assert.match(issued.number!, new RegExp(`^VSC-${year}-\\d+$`));
    listed = (await ok(sales, `/v1/admin/billing/invoices?orderId=${order.id}`, undefined, 'GET')) as unknown as Invoice[];
    assert.deepEqual(listed.map((invoice) => [invoice.status, invoice.number]), [['posted', issued.number]]);
    // Issuing twice changes nothing.
    const again = (await ok<{ invoices: Invoice[] }>(owner, '/v1/admin/gst/invoices/issue', { orderId: order.id })).invoices;
    assert.deepEqual(again.map((invoice) => invoice.number), [issued.number]);
  } finally {
    await sql`update gst_settings set gstin = ${saved!.gstin}`;
  }
});
