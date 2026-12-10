import type { ReactNode } from 'react';

import { discountsOf } from '@/data/billing';
import { DEFAULT_OPTIONS } from '@/data/formats';
import { computeInvoice, printUnit, invoiceAmount, invoiceDay, invoiceHsnTable, invoiceTaxRows } from '@/data/gst';
import { GSTIN, codeOfState, stateOfGstin } from '@/data/india';
import { r2 } from '@/data/purchases';
import type { FormatOptions, GstSettings, InvoiceItem, Order, SalesInvoice, StockItem } from '@/data/types';
import { rupeesInWords } from '@/lib/words';

/** The shop's own details from its general settings: what a bill prints when the GST settings aren't to hand. */
export type Company = { companyName: string; address: string; phone: string; email: string; logo: string };

/** How a counter bill looks, from Invoice Settings: its heading, logo, signature and footer. */
export type BillLook = { heading?: string; footer?: string; logo?: string | null; signature?: string | null };
/** A quotation printed in the same layout: its own number and validity instead of the invoice's. */
export type QuoteInfo = { validUntil?: string; title?: string; label?: string };

export const Pair = ({ label, value }: { label: string; value: ReactNode }) => (
  <>
    <dt>{label}</dt>
    <dd className="num">{value}</dd>
  </>
);

/** A day typed as a date prints as 5-Nov-26; anything else as typed. */
const printedDay = (value: string | undefined) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? invoiceDay(value) : (value ?? ''));
const balance = (value: number) => `${invoiceAmount(value)} ${value < 0 ? 'Cr' : 'Dr'}`;

/** The seller, consignee or buyer, as the invoice prints them. */
function Party({ title, name, address, gstin, state, code, contact, phone, email }: { title?: string; name: string; address?: string; gstin?: string; state?: string; code?: string; contact?: string; phone?: string; email?: string }) {
  return (
    <section className="tally__cell tally__party">
      {title && <div className="tally__label">{title}</div>}
      <strong className="tally__name">{name}</strong>
      {address && <div className="tally__address">{address}</div>}
      <dl className="tally__facts">
        {gstin && <Pair label="GSTIN/UIN" value={gstin} />}
        {state && <Pair label="State Name" value={`${state}${code ? `, Code : ${code}` : ''}`} />}
        {contact && <Pair label="Contact person" value={contact} />}
        {phone && <Pair label="Contact" value={phone} />}
        {email && <Pair label="E-Mail" value={email} />}
      </dl>
    </section>
  );
}

/**
 * An order's estimate: the tax invoice it would get, worked out as the server makes a draft (server/src/gst.ts): each
 * line's code, its name under it, HSN, unit and GST rate from Stock (18% if not set), MRP as the rate before GST.
 * shortcut: always CGST + SGST, as for a buyer in the shop's state; the draft invoice sets IGST for another state.
 */
export function estimateOf(order: Order, stock: StockItem[]): SalesInvoice {
  const items = new Map(stock.map((item) => [`${item.productId}\u0000${item.option}`, item]));
  const figures = computeInvoice(
    order.lines.map((line) => {
      const item = items.get(`${line.productId}\u0000${line.option ?? ''}`);
      return {
        productId: line.productId,
        option: line.option ?? '',
        description: line.optionCode ?? line.code,
        detail: line.option ? `${line.name} · ${line.option}` : line.name,
        hsn: item?.hsn ?? '',
        qty: line.qty,
        unit: item?.unit ?? ('pcs' as const),
        rate: line.mrp ?? item?.sellingPrice ?? 0,
        discountPct: 0,
        gstRate: item?.gstRate ?? 18,
      };
    }),
    false,
  );
  const day = new Date(order.createdAt).toLocaleDateString('en-CA');
  const unpriced = order.lines.filter((line) => line.mrp === undefined).length;
  return {
    id: '',
    orderId: order.id,
    orderNumber: order.number,
    invoiceDate: day,
    status: 'draft',
    customerName: order.customer,
    billingAddress: order.notes,
    interstate: false,
    taxable: figures.taxable,
    cgst: figures.cgst,
    sgst: figures.sgst,
    igst: figures.igst,
    roundOff: figures.roundOff,
    total: figures.total,
    notes: unpriced ? `${unpriced} item${unpriced === 1 ? ' is' : 's are'} priced from the catalogue: the rate is confirmed on the tax invoice.` : undefined,
    details: { buyerPhone: order.phone, reference: `${order.number} dt. ${invoiceDay(day)}`, paymentTerms: order.terms === 'cash' ? 'Cash' : order.terms === 'credit' ? 'Credit' : undefined },
    items: figures.lines,
    createdBy: '',
    createdAt: order.createdAt,
  };
}

/**
 * A tax invoice laid out as the shop's Tally invoices are, the same on screen and on paper. With `estimate`, the same
 * bill for an order not invoiced yet: titled ESTIMATE, with no invoice number or balance; with `quote`, a quotation (or
 * an order's estimate, with its own title). With `challan`, a delivery challan: goods and quantities, no prices or tax.
 * Without the GST settings (only Owners read them), the seller's details come from the shop's general settings.
 * Counter bills add a bill discount and charges (as ledger lines, the way Tally prints them), rates typed with GST, and
 * what has been received against the bill. A billing format's `options` hide parts or add the discount-amount column;
 * no option changes a figure.
 */
export function InvoiceDocument({
  invoice,
  settings,
  company,
  estimate = false,
  look,
  quote,
  options,
  challan = false,
}: {
  invoice: SalesInvoice;
  settings: (Pick<GstSettings, 'legalName' | 'tradeName' | 'gstin' | 'address' | 'pincode' | 'registrationType' | 'terms' | 'phone' | 'email' | 'bankName' | 'bankAccount' | 'bankBranchIfsc' | 'declaration' | 'jurisdiction'>) | null;
  company: Company;
  estimate?: boolean;
  look?: BillLook;
  quote?: QuoteInfo;
  options?: Partial<FormatOptions>;
  challan?: boolean;
}) {
  const show: FormatOptions = { ...DEFAULT_OPTIONS, ...options };
  const prices = !challan && show.prices;
  const cancelled = invoice.status === 'cancelled';
  const details = invoice.details ?? {};
  const goods = invoice.items.filter((item) => item.lineType !== 'charge');
  const charges = invoice.items.filter((item) => item.lineType === 'charge');
  const inclusive = Boolean(invoice.pricesIncludeGst);
  const discounts = discountsOf(invoice);
  const discount = discounts.total;
  const counter = invoice.source === 'counter' && !estimate && !quote;
  const paid = counter && !cancelled ? (invoice.paid ?? 0) : 0;
  const tax = r2(invoice.cgst + invoice.sgst + invoice.igst);
  const legalName = settings?.legalName || company.companyName;
  const sellerGstin = invoice.sellerGstin ?? settings?.gstin ?? '';
  const sellerState = stateOfGstin(sellerGstin);
  const taxRows = invoiceTaxRows(invoice.items, invoice.interstate);
  const hsnRows = invoiceHsnTable(invoice.items);
  const units = [...new Set(goods.map((item) => item.unit))];
  const totalQty = units.length === 1 ? `${Math.round(goods.reduce((sum, item) => sum + item.qty, 0) * 1000) / 1000} ${printUnit(units[0]!)}` : '';
  const shipGstin = details.shipGstin || '';
  const shipState = details.shipState || invoice.placeOfSupply || '';
  const shipCode = GSTIN.test(shipGstin) ? shipGstin.slice(0, 2) : codeOfState(shipState);
  const previous = estimate || quote || challan || !show.balance ? undefined : invoice.previousBalance;
  const phone = settings?.phone || company.phone;
  const email = settings?.email || company.email;
  const heading = look?.heading || (challan ? 'DELIVERY CHALLAN' : settings?.registrationType === 'composition' ? 'BILL OF SUPPLY' : 'TAX INVOICE');
  const title = challan
    ? cancelled
      ? `${heading} (CANCELLED)`
      : heading
    : quote
      ? quote.title || 'QUOTATION'
      : estimate
        ? 'ESTIMATE'
        : cancelled
          ? `${heading} (CANCELLED)`
          : counter && invoice.status === 'draft'
            ? `${heading} (DRAFT)`
            : heading;
  const logo = look?.logo || company.logo;
  const generated = quote ? (quote.title ? 'Estimate' : 'Quotation') : estimate ? 'Estimate' : challan ? 'Delivery Challan' : 'Invoice';

  const refs: [string, string | undefined][] = [
    quote ? [quote.label ?? 'Quotation No.', invoice.number] : estimate ? ['Order No.', invoice.orderNumber] : ['Invoice No.', invoice.number ?? (counter ? 'Draft' : '')],
    ['Dated', invoiceDay(invoice.invoiceDate)],
    quote ? ['Valid Until', printedDay(quote.validUntil)] : ['Delivery Note', details.deliveryNote],
    ['Mode/Terms of Payment', details.paymentTerms || (counter && invoice.dueDate ? `Credit, due ${invoiceDay(invoice.dueDate)}` : undefined)],
    ['Reference No. & Date.', details.reference],
    ['Other References', details.otherReferences || (invoice.quotationNumber ? `${invoice.quotationNumber.startsWith('EST') ? 'Estimate' : 'Quotation'} ${invoice.quotationNumber}` : undefined)],
    ['Buyer’s Order No.', details.buyerOrderNo],
    ['Dated', printedDay(details.buyerOrderDate)],
    ['Dispatch Doc No.', details.dispatchDocNo],
    ['Delivery Note Date', printedDay(details.deliveryNoteDate)],
    ['Dispatched through', details.dispatchedThrough],
    ['Destination', details.destination],
  ];
  const shownRefs = show.references === 'none' ? [] : show.references === 'filled' ? refs.filter(([, value]) => value) : refs;
  const showTerms = show.references === 'all' || (show.references === 'filled' && Boolean(details.deliveryTerms));
  const discountColumn = prices && show.discountColumn;
  const discountAmountColumn = prices && show.discountAmountColumn;
  // Sl, description, HSN, quantity, rate, per, [disc. %], [disc. ₹], amount; a challan: Sl, description, HSN, quantity, per.
  const columns = prices ? 7 + (discountColumn ? 1 : 0) + (discountAmountColumn ? 1 : 0) : 5;
  /** A ledger line under the goods (discount, charge, tax, rounding): the label in the description, a rate under Rate. */
  const ledger = (key: string, label: ReactNode, amount: ReactNode, extra: { hsn?: string; rate?: string; less?: boolean } = {}) => (
    <tr key={key}>
      <td />
      <td className="tally__ledger">
        {extra.less && <span className="tally__less">Less :</span>}
        <strong>{label}</strong>
      </td>
      <td>{extra.hsn}</td>
      <td />
      <td className="tally__n">{extra.rate}</td>
      {blanks(columns - 6)}
      <td className="tally__n">
        <strong>{amount}</strong>
      </td>
    </tr>
  );
  const balanceLines = prices && (discount > 0 || paid > 0 || (previous !== null && previous !== undefined));
  const declaration = quote
    ? quote.title
      ? `This is an estimate, not a tax invoice. Rates and taxes are as on its date${quote.validUntil ? `, valid until ${invoiceDay(quote.validUntil)}` : ''}; the tax invoice follows on delivery.`
      : `This is a quotation, not a tax invoice. Rates and taxes are as on its date${quote.validUntil ? `, valid until ${invoiceDay(quote.validUntil)}` : ''}.`
    : estimate
      ? 'This is an estimate, not a tax invoice. Rates and taxes are as on its date; the tax invoice follows.'
      : challan
        ? 'Goods sent as listed. This delivery challan is not a tax invoice.'
        : settings?.declaration;

  return (
    <div className="tally-scroll">
      <article className="tally" aria-label={quote ? `${quote.title ? 'Estimate' : 'Quotation'} ${invoice.number}` : estimate ? `Estimate for order ${invoice.orderNumber}` : challan ? `Delivery challan for ${invoice.number ?? 'a draft'}` : `Tax invoice ${invoice.number ?? '(draft)'}`}>
        <h2 className="tally__title">{title}</h2>
        <div className="tally__box">
          <div className="tally__top" style={shownRefs.length || showTerms ? undefined : { gridTemplateColumns: '1fr' }}>
            <div className="tally__parties">
              <section className="tally__cell tally__seller">
                {logo && <img className="tally__logo" src={logo} alt="" width={64} height={64} />}
                <div className="tally__party">
                  <strong className="tally__name">{legalName}</strong>
                  {settings?.tradeName && settings.tradeName.toLowerCase() !== legalName.toLowerCase() && <div>{settings.tradeName}</div>}
                  {(settings?.address || company.address) && <div className="tally__address">{settings?.address || company.address}</div>}
                  {sellerState && (
                    <div>
                      {sellerState}
                      {settings?.pincode ? ` - ${settings.pincode}` : ''}, India
                    </div>
                  )}
                  <dl className="tally__facts tally__facts--inline">
                    {sellerGstin && <Pair label="GSTIN/UIN" value={sellerGstin} />}
                    {sellerState && <Pair label="State Name" value={`${sellerState}, Code : ${sellerGstin.slice(0, 2)}`} />}
                    {phone && <Pair label="Contact" value={phone} />}
                    {email && <Pair label="E-Mail" value={email} />}
                  </dl>
                </div>
              </section>
              {show.consignee && (
                <Party
                  title="Consignee (Ship to)"
                  name={details.shipName || invoice.customerName}
                  address={details.shipAddress || invoice.billingAddress}
                  gstin={shipGstin || (details.shipName ? '' : invoice.customerGstin)}
                  state={shipState}
                  code={shipCode}
                  contact={details.shipContact}
                  phone={details.shipPhone}
                  email={details.shipEmail}
                />
              )}
              <Party
                title="Buyer (Bill to)"
                name={invoice.customerName}
                address={invoice.billingAddress}
                gstin={invoice.customerGstin || ''}
                state={invoice.placeOfSupply}
                code={invoice.posCode}
                contact={details.buyerContact}
                phone={details.buyerPhone || invoice.customerPhone}
                email={details.buyerEmail}
              />
            </div>
            {(shownRefs.length > 0 || showTerms) && (
              <div className="tally__refs">
                <dl className="tally__ref-grid">
                  {shownRefs.map(([label, value], index) => (
                    <div key={index} className="tally__ref">
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
                {showTerms && (
                  <dl className="tally__ref tally__ref--wide">
                    <dt>Terms of Delivery</dt>
                    <dd className="tally__address">{details.deliveryTerms}</dd>
                  </dl>
                )}
              </div>
            )}
          </div>

          <table className="tally__lines">
            <colgroup>
              {(prices ? ['5%', '', '11%', '10%', '10%', '6%', ...(discountColumn ? ['7%'] : []), ...(discountAmountColumn ? ['9%'] : []), '13%'] : ['6%', '', '14%', '14%', '8%']).map((width, index) => (
                <col key={index} style={width ? { width } : undefined} />
              ))}
            </colgroup>
            <thead>
              <tr>
                <th scope="col">
                  Sl
                  <br />
                  No.
                </th>
                <th scope="col">Description of Goods</th>
                <th scope="col">HSN/SAC</th>
                <th scope="col">Quantity</th>
                {prices && <th scope="col">Rate</th>}
                <th scope="col">per</th>
                {discountColumn && <th scope="col">Disc. %</th>}
                {discountAmountColumn && <th scope="col">Disc. Amt</th>}
                {prices && <th scope="col">Amount</th>}
              </tr>
            </thead>
            <tbody>
              {goods.map((item, index) => (
                <tr key={index}>
                  <td className="tally__c">{index + 1}</td>
                  <td>
                    <strong>{item.description}</strong>
                    {item.detail && <div className="tally__detail">{item.detail}</div>}
                  </td>
                  <td>{item.hsn}</td>
                  <td className="tally__n">
                    <strong>
                      {item.qty} {printUnit(item.unit)}
                    </strong>
                  </td>
                  {prices && (
                    <td className="tally__n">
                      {/* A rate typed with GST prints as the rate before it, so qty × rate still makes the amount. */}
                      {invoiceAmount(inclusive ? r2(item.rate / (1 + item.gstRate / 100)) : item.rate)}
                      {inclusive && <div className="tally__detail">Incl. tax {invoiceAmount(item.rate)}</div>}
                    </td>
                  )}
                  <td>{printUnit(item.unit)}</td>
                  {discountColumn && (
                    <td className="tally__n">
                      {item.discountPct ? `${item.discountPct} %` : ''}
                      {item.discountAmount && !discountAmountColumn ? <div>₹{invoiceAmount(item.discountAmount)}</div> : null}
                    </td>
                  )}
                  {discountAmountColumn && <td className="tally__n">{lineDiscount(item, inclusive) > 0 ? invoiceAmount(lineDiscount(item, inclusive)) : ''}</td>}
                  {prices && (
                    <td className="tally__n">
                      <strong>{invoiceAmount(item.amount)}</strong>
                    </td>
                  )}
                </tr>
              ))}
              {prices && (invoice.billDiscount ?? 0) > 0 && ledger('discount', 'Discount', `(-)${invoiceAmount(invoice.billDiscount ?? 0)}`, { less: true, rate: invoice.billDiscountPct ? `${invoice.billDiscountPct} %` : '' })}
              {prices && charges.map((item, index) => ledger(`charge-${index}`, item.description, invoiceAmount(item.amount), { hsn: item.hsn }))}
              {prices && (
                <tr>
                  {blanks(columns - 1)}
                  <td className="tally__n tally__subtotal">{invoiceAmount(invoice.taxable)}</td>
                </tr>
              )}
              {prices && taxRows.map((row) => ledger(row.label, row.label, invoiceAmount(row.amount), { rate: `${row.rate} %` }))}
              {prices && invoice.roundOff !== 0 && ledger('round', 'Rounding Off', `${invoice.roundOff < 0 ? '(-)' : ''}${invoiceAmount(invoice.roundOff)}`, { less: invoice.roundOff < 0 })}
              <tr className="tally__fill" aria-hidden>
                {blanks(columns)}
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td />
                <td className="tally__n">Total</td>
                <td />
                <td className="tally__n">
                  <strong>{totalQty}</strong>
                </td>
                {prices ? (
                  <>
                    {blanks(columns - 5)}
                    <td className="tally__n tally__grand">₹ {invoiceAmount(invoice.total)}</td>
                  </>
                ) : (
                  <td />
                )}
              </tr>
            </tfoot>
          </table>

          {prices && (show.amountInWords || balanceLines) && (
            <div className="tally__cell tally__words">
              <div className="tally__split">
                <span>{show.amountInWords ? 'Amount Chargeable (in words)' : ''}</span>
                <em>E. &amp; O.E</em>
              </div>
              {show.amountInWords && <strong>{rupeesInWords(invoice.total)}</strong>}
              {balanceLines && (
                <dl className="tally__balance">
                  {discount > 0 && <Pair label="Total Discount :" value={<strong>{invoiceAmount(discount)}</strong>} />}
                  {paid > 0 && <Pair label="Received :" value={<strong>{invoiceAmount(paid)}</strong>} />}
                  {paid > 0 && <Pair label="Balance Due :" value={<strong>{invoiceAmount(Math.max(0, r2(invoice.total - paid)))}</strong>} />}
                  {previous !== null && previous !== undefined && <Pair label="Previous Balance :" value={<strong>{balance(previous)}</strong>} />}
                  {previous !== null && previous !== undefined && <Pair label="Current Balance :" value={<strong>{balance(r2(previous + invoice.total - paid))}</strong>} />}
                </dl>
              )}
            </div>
          )}

          {prices && show.hsnSummary && (
            <table className="tally__hsn">
              <thead>
                <tr>
                  <th scope="col" rowSpan={2}>
                    HSN/SAC
                  </th>
                  <th scope="col" rowSpan={2}>
                    Taxable
                    <br />
                    Value
                  </th>
                  {invoice.interstate ? (
                    <th scope="colgroup" colSpan={2}>
                      IGST
                    </th>
                  ) : (
                    <>
                      <th scope="colgroup" colSpan={2}>
                        CGST
                      </th>
                      <th scope="colgroup" colSpan={2}>
                        SGST/UTGST
                      </th>
                    </>
                  )}
                  <th scope="col" rowSpan={2}>
                    Total
                    <br />
                    Tax Amount
                  </th>
                </tr>
                <tr>
                  {(invoice.interstate ? ['IGST'] : ['CGST', 'SGST']).map((head) => (
                    <HeadPair key={head} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {hsnRows.map((row) => (
                  <tr key={`${row.hsn}|${row.rate}`}>
                    <td>{row.hsn || '—'}</td>
                    <td className="tally__n">{invoiceAmount(row.taxable)}</td>
                    {invoice.interstate ? (
                      <>
                        <td className="tally__n">{row.rate}%</td>
                        <td className="tally__n">{invoiceAmount(row.heads.igst)}</td>
                      </>
                    ) : (
                      <>
                        <td className="tally__n">{row.rate / 2}%</td>
                        <td className="tally__n">{invoiceAmount(row.heads.cgst)}</td>
                        <td className="tally__n">{row.rate / 2}%</td>
                        <td className="tally__n">{invoiceAmount(row.heads.sgst)}</td>
                      </>
                    )}
                    <td className="tally__n">{invoiceAmount(row.tax)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" className="tally__n">
                    Total
                  </th>
                  <td className="tally__n">{invoiceAmount(invoice.taxable)}</td>
                  {invoice.interstate ? (
                    <>
                      <td />
                      <td className="tally__n">{invoiceAmount(invoice.igst)}</td>
                    </>
                  ) : (
                    <>
                      <td />
                      <td className="tally__n">{invoiceAmount(invoice.cgst)}</td>
                      <td />
                      <td className="tally__n">{invoiceAmount(invoice.sgst)}</td>
                    </>
                  )}
                  <td className="tally__n">{invoiceAmount(tax)}</td>
                </tr>
              </tfoot>
            </table>
          )}

          <div className="tally__end">
            <div className="tally__end-left">
              {prices && show.amountInWords && (
                <p>
                  Tax Amount (in words) : <strong>{rupeesInWords(tax)}</strong>
                </p>
              )}
              {invoice.notes && (
                <p className="tally__address">
                  <span className="tally__label">Remarks:</span> {invoice.notes}
                </p>
              )}
              {show.declaration && (
                <div className="tally__declaration">
                  <span className="tally__label tally__label--rule">Declaration</span>
                  <div className="tally__address">{declaration}</div>
                  {settings?.terms && <div className="tally__address">{settings.terms}</div>}
                </div>
              )}
            </div>
            <div className="tally__end-right">
              {prices && show.bankDetails && settings && (settings.bankName || settings.bankAccount || settings.bankBranchIfsc) && (
                <div className="tally__bank">
                  <div>Company’s Bank Details</div>
                  <dl className="tally__facts">
                    {settings.bankName && <Pair label="Bank Name" value={<strong>{settings.bankName}</strong>} />}
                    {settings.bankAccount && <Pair label="A/c No." value={<strong>{settings.bankAccount}</strong>} />}
                    {settings.bankBranchIfsc && <Pair label="Branch & IFS Code" value={<strong>{settings.bankBranchIfsc}</strong>} />}
                  </dl>
                </div>
              )}
              {show.signature && (
                <div className="tally__sign">
                  <strong>for {legalName}</strong>
                  {look?.signature && <img className="tally__signature" src={look.signature} alt="" height={40} />}
                  <span>Authorised Signatory</span>
                </div>
              )}
            </div>
          </div>
        </div>
        {show.jurisdiction && settings?.jurisdiction && <p className="tally__after">{settings.jurisdiction}</p>}
        {look?.footer && <p className="tally__after">{look.footer}</p>}
        <p className="tally__after">This is a Computer Generated {generated}</p>
      </article>
    </div>
  );
}

/** A goods line's whole discount in rupees, before GST: what qty × rate comes to, less what the line is billed at. */
const lineDiscount = (item: InvoiceItem, inclusive: boolean) => Math.max(0, r2(item.qty * (inclusive ? r2(item.rate / (1 + item.gstRate / 100)) : item.rate) - item.amount));

/** Empty cells that keep the invoice's column lines running down the page. */
const blanks = (count: number) => Array.from({ length: count }, (_, index) => <td key={index} />);

const HeadPair = () => (
  <>
    <th scope="col">Rate</th>
    <th scope="col">Amount</th>
  </>
);
