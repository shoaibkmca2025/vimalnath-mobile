import type { Format, FormatOptions } from './formats.ts';

/**
 * A bill as a printable page, laid out as the shop's Tally invoices are (their VSC-26-27-412): the seller, consignee and
 * buyer beside the reference boxes, the lines with rate, per, discount and amount, the tax ledgers and rounding under them,
 * the amount in words with the previous and current balance, the HSN/SAC table, the tax in words, the declaration, bank
 * details and signatory, the jurisdiction. The admin draws the same layout (admin/src/components/InvoiceDocument.tsx);
 * this copy is for the customer's app, where it becomes an A4 PDF (expo-print on phones, the browser on the web).
 *
 * Every figure is printed as stored on the bill: nothing is worked out again here, so the customer's PDF and the shop's
 * copy can't disagree. A format only decides the heading, the look and which parts show.
 */

export type DocKind = 'invoice' | 'estimate' | 'challan';

export type DocLine = {
  description: string;
  detail?: string;
  hsn?: string;
  qty: number;
  unit: string;
  rate: number;
  discountPct?: number;
  discountAmount?: number;
  lineType?: 'goods' | 'charge';
  amount: number;
  billDiscount?: number;
  gstRate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
};

export type DocDetails = Partial<Record<
  | 'buyerContact' | 'buyerPhone' | 'buyerEmail' | 'shipName' | 'shipAddress' | 'shipGstin' | 'shipState' | 'shipContact' | 'shipPhone' | 'shipEmail'
  | 'deliveryNote' | 'paymentTerms' | 'reference' | 'otherReferences' | 'buyerOrderNo' | 'buyerOrderDate' | 'dispatchDocNo' | 'deliveryNoteDate'
  | 'dispatchedThrough' | 'destination' | 'deliveryTerms',
  string
>>;

/** A tax invoice or an estimate in the shape `invoices()` and `quotations()` give them. */
export type DocRecord = {
  number?: string | null;
  date: string;
  status: string;
  orderNumber?: string | null;
  customerName: string;
  customerGstin?: string | null;
  customerPhone?: string | null;
  billingAddress?: string | null;
  placeOfSupply?: string | null;
  posCode?: string | null;
  interstate: boolean;
  sellerGstin?: string | null;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  roundOff: number;
  total: number;
  billDiscount?: number;
  billDiscountPct?: number | null;
  pricesIncludeGst?: boolean;
  notes?: string | null;
  details?: DocDetails | null;
  previousBalance?: number | null;
  /** Received against a counter bill (an order's invoice is paid through the order). */
  paid?: number | null;
  counter?: boolean;
  dueDate?: string | null;
  validUntil?: string | null;
  quotationNumber?: string | null;
  items: DocLine[];
};

export type Shop = {
  legalName: string;
  tradeName: string;
  gstin: string;
  address: string;
  pincode: string;
  phone: string;
  email: string;
  registrationType: 'regular' | 'composition';
  bankName: string;
  bankAccount: string;
  bankBranchIfsc: string;
  declaration: string;
  terms: string;
  jurisdiction: string;
};

export type Look = { format: Format | null; logo?: string | null; signature?: string | null; units: Map<string, string>; states: Record<string, string> };

const esc = (value: unknown) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const r2 = (value: number) => Math.round(value * 100 * (1 + 4 * Number.EPSILON)) / 100;
const money = (value: number) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(value));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-11-05 → 5-Nov-26, as the invoice prints dates; anything else as typed. */
export const invoiceDay = (day: string | null | undefined) => {
  if (!day || !/^\d{4}-\d{2}-\d{2}/.test(day)) return day ?? '';
  const [year, month, date] = day.slice(0, 10).split('-').map(Number) as [number, number, number];
  return `${date}-${MONTHS[month - 1]}-${String(year).slice(2)}`;
};

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const twoDigits = (value: number) => (value < 20 ? ONES[value]! : `${TENS[Math.floor(value / 10)]}${value % 10 ? ` ${ONES[value % 10]}` : ''}`);
const threeDigits = (value: number) => [Math.floor(value / 100) ? `${ONES[Math.floor(value / 100)]} Hundred` : '', value % 100 ? twoDigits(value % 100) : ''].filter(Boolean).join(' ');
function integerWords(value: number): string {
  if (value === 0) return 'Zero';
  const crore = Math.floor(value / 10_000_000);
  const lakh = Math.floor((value % 10_000_000) / 100_000);
  const thousand = Math.floor((value % 100_000) / 1000);
  const rest = value % 1000;
  return [crore ? `${integerWords(crore)} Crore` : '', lakh ? `${twoDigits(lakh)} Lakh` : '', thousand ? `${twoDigits(thousand)} Thousand` : '', rest ? threeDigits(rest) : ''].filter(Boolean).join(' ');
}
/** "INR Twenty Eight Thousand Six Hundred Thirty Nine Only", "… and Seventy paise Only", the Indian way (lakh, crore). */
export function rupeesInWords(amount: number) {
  const paiseTotal = Math.round(Math.abs(amount) * 100);
  const paise = paiseTotal % 100;
  return `INR ${integerWords(Math.floor(paiseTotal / 100))}${paise ? ` and ${twoDigits(paise)} paise` : ''} Only`;
}

/** The tax rows under the lines, one per head and rate: CGST @9%, SGST @9% (or IGST @18%). */
export function taxRows(items: DocLine[], interstate: boolean) {
  const rates = [...new Set(items.map((item) => item.gstRate))].filter((rate) => rate > 0).sort((a, b) => a - b);
  const total = (group: DocLine[], head: 'cgst' | 'sgst' | 'igst') => r2(group.reduce((sum, item) => sum + item[head], 0));
  return rates.flatMap((rate) => {
    const group = items.filter((item) => item.gstRate === rate);
    return interstate
      ? [{ label: `IGST @${rate}%`, rate, amount: total(group, 'igst') }]
      : [
          { label: `CGST @${rate / 2}%`, rate: rate / 2, amount: total(group, 'cgst') },
          { label: `SGST @${rate / 2}%`, rate: rate / 2, amount: total(group, 'sgst') },
        ];
  });
}

/** The HSN/SAC summary: taxable value and tax for each HSN and rate. */
export function hsnTable(items: DocLine[]) {
  const rows = new Map<string, { hsn: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number; tax: number }>();
  for (const item of items) {
    const key = `${item.hsn ?? ''}|${item.gstRate}`;
    const row = rows.get(key) ?? { hsn: item.hsn ?? '', rate: item.gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 };
    row.taxable = r2(row.taxable + item.taxable);
    row.cgst = r2(row.cgst + item.cgst);
    row.sgst = r2(row.sgst + item.sgst);
    row.igst = r2(row.igst + item.igst);
    row.tax = r2(row.cgst + row.sgst + row.igst);
    rows.set(key, row);
  }
  return [...rows.values()];
}

/** A line's rate before GST, as printed: a rate typed with GST in it is taken back to before it. */
const rateBefore = (item: DocLine, inclusive: boolean) => (inclusive ? r2(item.rate / (1 + item.gstRate / 100)) : item.rate);
/** A goods line's whole discount in rupees, before GST: what qty × rate comes to, less what the line is billed at. */
const lineDiscount = (item: DocLine, inclusive: boolean) => Math.max(0, r2(item.qty * rateBefore(item, inclusive) - item.amount));

/** The heading a document prints under: a format's own, else what it legally is. An estimate is never a tax invoice. */
export function headingOf(kind: DocKind, record: Pick<DocRecord, 'status'>, shop: Pick<Shop, 'registrationType'>, format: Format | null) {
  const own = format && format.document === kind ? format.heading.trim() : '';
  const base = own || (kind === 'estimate' ? 'ESTIMATE' : kind === 'challan' ? 'DELIVERY CHALLAN' : shop.registrationType === 'composition' ? 'BILL OF SUPPLY' : 'TAX INVOICE');
  if (record.status === 'cancelled') return `${base} (CANCELLED)`;
  if (kind === 'invoice' && record.status === 'draft') return `${base} (DRAFT)`;
  return base;
}

const pair = (label: string, value: string) => (value ? `<dt>${esc(label)}</dt><dd>${value}</dd>` : '');

function party(title: string, name: string, address: string, facts: [string, string][]) {
  return `<section class="cell party">
    ${title ? `<div class="label">${esc(title)}</div>` : ''}
    <strong class="name">${esc(name)}</strong>
    ${address ? `<div class="address">${esc(address)}</div>` : ''}
    <dl class="facts">${facts.map(([label, value]) => pair(label, esc(value))).join('')}</dl>
  </section>`;
}

/** The whole page, ready for expo-print or a browser's print. */
export function documentHtml(kind: DocKind, record: DocRecord, shop: Shop, look: Look): string {
  const format = look.format && look.format.document === kind ? look.format : null;
  const options: FormatOptions = format?.options ?? {
    references: 'all',
    consignee: true,
    hsnSummary: true,
    bankDetails: true,
    balance: kind === 'invoice',
    declaration: true,
    amountInWords: true,
    signature: true,
    discountColumn: true,
    discountAmountColumn: false,
    prices: kind !== 'challan',
    jurisdiction: true,
  };
  const prices = kind !== 'challan' && options.prices;
  const details = record.details ?? {};
  const unit = (code: string) => look.units.get(code) ?? code.toUpperCase();
  const inclusive = Boolean(record.pricesIncludeGst);
  const goods = record.items.filter((item) => item.lineType !== 'charge');
  const charges = record.items.filter((item) => item.lineType === 'charge');
  const cancelled = record.status === 'cancelled';
  const counter = Boolean(record.counter) && kind === 'invoice';
  const paid = counter && !cancelled ? (record.paid ?? 0) : 0;
  const tax = r2(record.cgst + record.sgst + record.igst);
  const discount = r2(goods.reduce((sum, item) => sum + lineDiscount(item, inclusive), 0) + (record.billDiscount ?? 0));
  const sellerGstin = record.sellerGstin || shop.gstin;
  const sellerState = look.states[sellerGstin.slice(0, 2)] ?? '';
  const units = [...new Set(goods.map((item) => item.unit))];
  const totalQty = units.length === 1 ? `${Math.round(goods.reduce((sum, item) => sum + item.qty, 0) * 1000) / 1000} ${unit(units[0]!)}` : '';
  const shipGstin = details.shipGstin || '';
  const shipState = details.shipState || record.placeOfSupply || '';
  const stateCodeOf = (state: string) => Object.entries(look.states).find(([, name]) => name.toLowerCase() === state.toLowerCase())?.[0] ?? '';
  const shipCode = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(shipGstin) ? shipGstin.slice(0, 2) : stateCodeOf(shipState);
  const previous = kind === 'invoice' && options.balance ? record.previousBalance : null;
  const balance = (value: number) => `${money(value)} ${value < 0 ? 'Cr' : 'Dr'}`;
  const title = headingOf(kind, record, shop, format);
  const color = format?.themeColor ?? '#2458e8';

  const refs: [string, string | undefined][] = [
    kind === 'estimate' ? ['Estimate No.', record.number ?? ''] : ['Invoice No.', record.number ?? (counter ? 'Draft' : '')],
    ['Dated', invoiceDay(record.date)],
    kind === 'estimate' ? ['Valid Until', invoiceDay(record.validUntil)] : ['Delivery Note', details.deliveryNote],
    ['Mode/Terms of Payment', details.paymentTerms || (counter && record.dueDate ? `Credit, due ${invoiceDay(record.dueDate)}` : undefined)],
    ['Reference No. & Date.', details.reference],
    ['Other References', details.otherReferences || (record.quotationNumber ? `Estimate ${record.quotationNumber}` : undefined)],
    ['Buyer’s Order No.', details.buyerOrderNo || record.orderNumber || undefined],
    ['Dated', invoiceDay(details.buyerOrderDate)],
    ['Dispatch Doc No.', details.dispatchDocNo],
    ['Delivery Note Date', invoiceDay(details.deliveryNoteDate)],
    ['Dispatched through', details.dispatchedThrough],
    ['Destination', details.destination],
  ];
  const shownRefs = options.references === 'none' ? [] : options.references === 'filled' ? refs.filter(([, value]) => value) : refs;
  const showTerms = options.references === 'all' || (options.references === 'filled' && details.deliveryTerms);

  const discountColumn = prices && options.discountColumn;
  const discountAmountColumn = prices && options.discountAmountColumn;
  // Sl, description, HSN, quantity, rate, per, [disc. %], [disc. ₹], amount; a challan: Sl, description, HSN, quantity, per.
  const columns = prices ? 7 + (discountColumn ? 1 : 0) + (discountAmountColumn ? 1 : 0) : 5;
  const blanks = (count: number) => '<td></td>'.repeat(Math.max(0, count));
  /** A ledger line under the goods (discount, charge, tax, rounding): its label in the description and its amount last. */
  const ledger = (label: string, amount: string, options: { less?: boolean; hsn?: string; rate?: string } = {}) => {
    if (!prices) return '';
    const before = columns - 3; // Sl, description … amount
    const cells: string[] = [];
    // HSN, quantity, rate, per, disc. %, disc. ₹: the rate column carries a tax rate.
    for (let index = 0; index < before; index += 1) {
      if (index === 0) cells.push(`<td>${esc(options.hsn ?? '')}</td>`);
      else if (index === 2) cells.push(`<td class="n">${esc(options.rate ?? '')}</td>`);
      else cells.push('<td></td>');
    }
    return `<tr><td></td><td class="ledger">${options.less ? '<span class="less">Less :</span>' : ''}<strong>${esc(label)}</strong></td>${cells.join('')}<td class="n"><strong>${amount}</strong></td></tr>`;
  };

  const lineRows = goods
    .map((item, index) => {
      const qty = `<td class="n"><strong>${esc(item.qty)} ${esc(unit(item.unit))}</strong></td>`;
      const description = `<td><strong>${esc(item.description)}</strong>${item.detail ? `<div class="detail">${esc(item.detail)}</div>` : ''}</td>`;
      if (!prices) return `<tr><td class="c">${index + 1}</td>${description}<td>${esc(item.hsn ?? '')}</td>${qty}<td>${esc(unit(item.unit))}</td></tr>`;
      const pct = item.discountPct ? `${esc(item.discountPct)} %` : '';
      const fixed = item.discountAmount ? `₹${money(item.discountAmount)}` : '';
      return `<tr>
        <td class="c">${index + 1}</td>${description}<td>${esc(item.hsn ?? '')}</td>${qty}
        <td class="n">${money(rateBefore(item, inclusive))}${inclusive ? `<div class="detail">Incl. tax ${money(item.rate)}</div>` : ''}</td>
        <td>${esc(unit(item.unit))}</td>
        ${discountColumn ? `<td class="n">${pct}${!discountAmountColumn && fixed ? `<div>${fixed}</div>` : ''}</td>` : ''}
        ${discountAmountColumn ? `<td class="n">${lineDiscount(item, inclusive) > 0 ? money(lineDiscount(item, inclusive)) : ''}</td>` : ''}
        <td class="n"><strong>${money(item.amount)}</strong></td>
      </tr>`;
    })
    .join('');

  const head = prices
    ? `<th>Sl<br />No.</th><th>Description of Goods</th><th>HSN/SAC</th><th>Quantity</th><th>Rate</th><th>per</th>${discountColumn ? '<th>Disc. %</th>' : ''}${discountAmountColumn ? '<th>Disc. Amt</th>' : ''}<th>Amount</th>`
    : '<th>Sl<br />No.</th><th>Description of Goods</th><th>HSN/SAC</th><th>Quantity</th><th>per</th>';
  const widths = prices
    ? ['5%', '', '11%', '10%', '10%', '6%', ...(discountColumn ? ['7%'] : []), ...(discountAmountColumn ? ['9%'] : []), '13%']
    : ['6%', '', '14%', '14%', '8%'];

  const hsnRows = hsnTable(record.items);
  const hsn = prices && options.hsnSummary
    ? `<table class="hsn">
        <thead>
          <tr><th rowspan="2">HSN/SAC</th><th rowspan="2">Taxable<br />Value</th>${record.interstate ? '<th colspan="2">IGST</th>' : '<th colspan="2">CGST</th><th colspan="2">SGST/UTGST</th>'}<th rowspan="2">Total<br />Tax Amount</th></tr>
          <tr>${(record.interstate ? ['IGST'] : ['CGST', 'SGST']).map(() => '<th>Rate</th><th>Amount</th>').join('')}</tr>
        </thead>
        <tbody>${hsnRows
          .map(
            (row) => `<tr><td>${esc(row.hsn || '—')}</td><td class="n">${money(row.taxable)}</td>${
              record.interstate
                ? `<td class="n">${row.rate}%</td><td class="n">${money(row.igst)}</td>`
                : `<td class="n">${row.rate / 2}%</td><td class="n">${money(row.cgst)}</td><td class="n">${row.rate / 2}%</td><td class="n">${money(row.sgst)}</td>`
            }<td class="n">${money(row.tax)}</td></tr>`,
          )
          .join('')}</tbody>
        <tfoot><tr><th class="n">Total</th><td class="n">${money(record.taxable)}</td>${
          record.interstate ? `<td></td><td class="n">${money(record.igst)}</td>` : `<td></td><td class="n">${money(record.cgst)}</td><td></td><td class="n">${money(record.sgst)}</td>`
        }<td class="n">${money(tax)}</td></tr></tfoot>
      </table>`
    : '';

  const declaration =
    kind === 'estimate'
      ? `This is an estimate, not a tax invoice. Rates and taxes are as on its date${record.validUntil ? `, valid until ${invoiceDay(record.validUntil)}` : ''}; the tax invoice follows on delivery.`
      : kind === 'challan'
        ? 'Goods sent as listed. This delivery challan is not a tax invoice.'
        : format?.declaration || shop.declaration;
  const terms = format?.terms || shop.terms;
  const showBank = prices && options.bankDetails && (shop.bankName || shop.bankAccount || shop.bankBranchIfsc);
  const balanceLines = [
    discount > 0 && prices ? pair('Total Discount :', `<strong>${money(discount)}</strong>`) : '',
    paid > 0 ? pair('Received :', `<strong>${money(paid)}</strong>`) : '',
    paid > 0 ? pair('Balance Due :', `<strong>${money(Math.max(0, r2(record.total - paid)))}</strong>`) : '',
    previous !== null && previous !== undefined ? pair('Previous Balance :', `<strong>${balance(previous)}</strong>`) : '',
    previous !== null && previous !== undefined ? pair('Current Balance :', `<strong>${balance(r2(previous + record.total - paid))}</strong>`) : '',
  ].join('');
  const generated = kind === 'estimate' ? 'Estimate' : kind === 'challan' ? 'Delivery Challan' : 'Invoice';
  const paper = format?.paperSize === 'A5' ? 'A5' : 'A4';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(title)} ${esc(record.number ?? '')}</title>
<style>
  @page { size: ${paper}; margin: 10mm 9mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #111; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: ${paper === 'A5' ? '9px' : '10.5px'}; line-height: 1.32; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .doc { max-width: 190mm; margin: 0 auto; }
  h1 { margin: 0 0 4px; font-size: 1.3em; text-align: center; letter-spacing: .02em; }
  .accent { height: 3px; margin: 0 0 6px; background: ${esc(color)}; }
  .box { border: 1px solid #111; }
  .top { display: grid; grid-template-columns: 1fr 1fr; border-bottom: 1px solid #111; }
  .top.solo { grid-template-columns: 1fr; }
  .parties > * + * { border-top: 1px solid #111; }
  .cell { padding: 3px 5px; }
  .party { display: grid; align-content: start; gap: 1px; }
  .seller { display: flex; gap: 6px; align-items: flex-start; }
  .seller img { width: 56px; height: 56px; object-fit: contain; flex: none; }
  .name { font-weight: 700; }
  .label, .ref dt { color: #444; }
  .address { white-space: pre-line; }
  .facts { display: grid; grid-template-columns: max-content 1fr; gap: 0 5px; margin: 2px 0 0; }
  .facts dd { margin: 0; }
  .facts dd::before { content: ': '; }
  .refs { display: flex; flex-direction: column; border-left: 1px solid #111; }
  .ref-grid { display: grid; grid-template-columns: 1fr 1fr; margin: 0; }
  .ref { min-height: 32px; margin: 0; padding: 2px 5px; border-bottom: 1px solid #111; }
  .ref-grid .ref:nth-child(odd) { border-right: 1px solid #111; }
  .ref dt { font-size: .92em; }
  .ref dd { margin: 0; font-weight: 700; }
  .ref.wide { flex: 1; border-bottom: 0; }
  table { width: 100%; border-collapse: collapse; }
  .lines { margin: 0; }
  .lines thead { display: table-header-group; }
  .lines tfoot { display: table-row-group; }
  .lines tr, .hsn tr { page-break-inside: avoid; break-inside: avoid; }
  .lines th, .hsn th, .hsn td { padding: 2px 4px; border: 1px solid #111; font-weight: 400; text-align: center; vertical-align: middle; }
  .lines td { padding: 2px 4px; border-left: 1px solid #111; border-right: 1px solid #111; vertical-align: top; }
  .lines tfoot td { border-top: 1px solid #111; border-bottom: 1px solid #111; }
  .lines tr > :first-child, .hsn tr > :first-child { border-left: 0; }
  .lines tr > :last-child, .hsn tr > :last-child { border-right: 0; }
  .lines thead th { border-top: 0; }
  .n { text-align: right; white-space: nowrap; }
  .hsn td.n, .hsn th.n { text-align: right; }
  .c { text-align: center; }
  .detail { padding-left: 10px; font-size: .92em; font-style: italic; }
  .subtotal { border-top: 1px solid #111; }
  .ledger { font-style: italic; text-align: right; }
  .less { float: left; }
  .fill td { height: 28px; }
  .grand { font-size: 1.1em; font-weight: 700; }
  .words { display: grid; gap: 2px; border-bottom: 1px solid #111; }
  .split { display: flex; justify-content: space-between; gap: 8px; }
  .balance { display: grid; grid-template-columns: max-content max-content; justify-content: end; gap: 0 8px; margin: 3px 0 0; }
  .balance dd { margin: 0; text-align: right; }
  .hsn { border-bottom: 1px solid #111; }
  .hsn thead th { border-top: 0; }
  .end { display: grid; grid-template-columns: 1fr 1fr; page-break-inside: avoid; break-inside: avoid; }
  .end-left { display: flex; flex-direction: column; gap: 4px; padding: 3px 5px; }
  .end-left p { margin: 0; }
  .declaration { margin-top: auto; padding-top: 10px; }
  .rule { text-decoration: underline; }
  .end-right { display: flex; flex-direction: column; justify-content: flex-end; }
  .bank { padding: 3px 5px; }
  .sign { display: flex; flex-direction: column; align-items: flex-end; justify-content: space-between; min-height: 62px; padding: 3px 5px; border-top: 1px solid #111; border-left: 1px solid #111; }
  .sign img { max-width: 140px; max-height: 40px; object-fit: contain; }
  .after { margin: 3px 0 0; font-size: .92em; text-align: center; }
  .void { color: #b42318; }
</style>
</head>
<body>
<article class="doc">
  <h1${cancelled ? ' class="void"' : ''}>${esc(title)}</h1>
  ${format && format.layout !== 'classic' ? '<div class="accent"></div>' : ''}
  <div class="box">
    <div class="top${shownRefs.length || showTerms ? '' : ' solo'}">
      <div class="parties">
        <section class="cell seller">
          ${look.logo ? `<img src="${esc(look.logo)}" alt="" />` : ''}
          <div class="party">
            <strong class="name">${esc(shop.legalName)}</strong>
            ${shop.tradeName && shop.tradeName.toLowerCase() !== shop.legalName.toLowerCase() ? `<div>${esc(shop.tradeName)}</div>` : ''}
            ${shop.address ? `<div class="address">${esc(shop.address)}</div>` : ''}
            ${sellerState ? `<div>${esc(sellerState)}${shop.pincode ? ` - ${esc(shop.pincode)}` : ''}, India</div>` : ''}
            <dl class="facts">
              ${pair('GSTIN/UIN', esc(sellerGstin))}
              ${sellerState ? pair('State Name', `${esc(sellerState)}, Code : ${esc(sellerGstin.slice(0, 2))}`) : ''}
              ${pair('Contact', esc(shop.phone))}
              ${pair('E-Mail', esc(shop.email))}
            </dl>
          </div>
        </section>
        ${
          options.consignee
            ? party('Consignee (Ship to)', details.shipName || record.customerName, details.shipAddress || record.billingAddress || '', [
                ['GSTIN/UIN', shipGstin || (details.shipName ? '' : (record.customerGstin ?? ''))],
                ['State Name', shipState ? `${shipState}${shipCode ? `, Code : ${shipCode}` : ''}` : ''],
                ['Contact person', details.shipContact ?? ''],
                ['Contact', details.shipPhone ?? ''],
                ['E-Mail', details.shipEmail ?? ''],
              ])
            : ''
        }
        ${party('Buyer (Bill to)', record.customerName, record.billingAddress ?? '', [
          ['GSTIN/UIN', record.customerGstin ?? ''],
          ['State Name', record.placeOfSupply ? `${record.placeOfSupply}${record.posCode ? `, Code : ${record.posCode}` : ''}` : ''],
          ['Contact person', details.buyerContact ?? ''],
          ['Contact', details.buyerPhone || record.customerPhone || ''],
          ['E-Mail', details.buyerEmail ?? ''],
        ])}
      </div>
      ${
        shownRefs.length || showTerms
          ? `<div class="refs">
        <dl class="ref-grid">${shownRefs.map(([label, value]) => `<div class="ref"><dt>${esc(label)}</dt><dd>${esc(value ?? '')}</dd></div>`).join('')}</dl>
        ${showTerms ? `<dl class="ref wide"><dt>Terms of Delivery</dt><dd class="address">${esc(details.deliveryTerms ?? '')}</dd></dl>` : ''}
      </div>`
          : ''
      }
    </div>

    <table class="lines">
      <colgroup>${widths.map((width) => (width ? `<col style="width:${width}" />` : '<col />')).join('')}</colgroup>
      <thead><tr>${head}</tr></thead>
      <tbody>
        ${lineRows}
        ${(record.billDiscount ?? 0) > 0 ? ledger('Discount', `(-)${money(record.billDiscount ?? 0)}`, { less: true, rate: record.billDiscountPct ? `${record.billDiscountPct} %` : '' }) : ''}
        ${charges.map((item) => ledger(item.description, money(item.amount), { hsn: item.hsn ?? '' })).join('')}
        ${prices ? `<tr>${blanks(columns - 1)}<td class="n subtotal">${money(record.taxable)}</td></tr>` : ''}
        ${taxRows(record.items, record.interstate).map((row) => ledger(row.label, money(row.amount), { rate: `${row.rate} %` })).join('')}
        ${record.roundOff !== 0 ? ledger('Rounding Off', `${record.roundOff < 0 ? '(-)' : ''}${money(record.roundOff)}`, { less: record.roundOff < 0 }) : ''}
        <tr class="fill">${blanks(columns)}</tr>
      </tbody>
      <tfoot>
        <tr><td></td><td class="n">Total</td><td></td><td class="n"><strong>${esc(totalQty)}</strong></td>${
          prices ? `${blanks(columns - 5)}<td class="n grand">₹ ${money(record.total)}</td>` : '<td></td>'
        }</tr>
      </tfoot>
    </table>

    ${
      prices && (options.amountInWords || balanceLines)
        ? `<div class="cell words">
      <div class="split"><span>${options.amountInWords ? 'Amount Chargeable (in words)' : ''}</span><em>E. &amp; O.E</em></div>
      ${options.amountInWords ? `<strong>${esc(rupeesInWords(record.total))}</strong>` : ''}
      ${balanceLines ? `<dl class="balance">${balanceLines}</dl>` : ''}
    </div>`
        : ''
    }
    ${hsn}
    <div class="end">
      <div class="end-left">
        ${prices && options.amountInWords ? `<p>Tax Amount (in words) : <strong>${esc(rupeesInWords(tax))}</strong></p>` : ''}
        ${record.notes ? `<p class="address"><span class="label">Remarks:</span> ${esc(record.notes)}</p>` : ''}
        ${
          options.declaration
            ? `<div class="declaration"><span class="label rule">Declaration</span><div class="address">${esc(declaration)}</div>${terms ? `<div class="address">${esc(terms)}</div>` : ''}</div>`
            : ''
        }
      </div>
      <div class="end-right">
        ${
          showBank
            ? `<div class="bank"><div>Company’s Bank Details</div><dl class="facts">${pair('Bank Name', `<strong>${esc(shop.bankName)}</strong>`)}${pair('A/c No.', `<strong>${esc(shop.bankAccount)}</strong>`)}${pair('Branch &amp; IFS Code', `<strong>${esc(shop.bankBranchIfsc)}</strong>`)}</dl></div>`
            : ''
        }
        ${
          options.signature
            ? `<div class="sign"><strong>for ${esc(shop.legalName)}</strong>${look.signature ? `<img src="${esc(look.signature)}" alt="" />` : ''}<span>Authorised Signatory</span></div>`
            : ''
        }
      </div>
    </div>
  </div>
  ${options.jurisdiction && shop.jurisdiction ? `<p class="after">${esc(shop.jurisdiction)}</p>` : ''}
  ${format?.footer ? `<p class="after">${esc(format.footer)}</p>` : ''}
  <p class="after">This is a Computer Generated ${generated}</p>
</article>
</body>
</html>`;
}
