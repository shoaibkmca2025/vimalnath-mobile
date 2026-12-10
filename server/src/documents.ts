import { HTTPException } from 'hono/http-exception';
import type { Sql, TransactionSql } from 'postgres';

import { quotations } from './billing.ts';
import { formatFor } from './formats.ts';
import { GST_STATES, gstSettings, invoices } from './gst.ts';
import { documentHtml, headingOf, type DocKind, type DocRecord, type Shop } from './invoice-html.ts';

/**
 * A bill or estimate as a printable page (invoice-html.ts), from what is saved: the posted invoice's own figures, the
 * shop's GST details, and the format it prints in. The customer's app downloads, views and shares exactly this, so it is
 * the same invoice the admin keeps.
 */

type Db = Sql | TransactionSql;

/** A photo from the media library as a data: address, so the PDF needs nothing from the network. */
async function mediaUri(sql: Db, path: string | null | undefined) {
  const match = path ? /^\/v1\/media\/([a-f0-9]{24})\.webp$/.exec(path) : null;
  if (!match) return null;
  const [file] = await sql`select coalesce(medium, data) as body from media_files where id = ${match[1]!} and type = 'image/webp'`;
  return file?.body ? `data:image/webp;base64,${Buffer.from(file.body as Uint8Array).toString('base64')}` : null;
}

/** The seller as bills print it: GST Settings, else the shop's general details. */
export async function shopOf(sql: Db): Promise<Shop & { logo: string | null }> {
  const gst = await gstSettings(sql);
  const general = Object.fromEntries((await sql`select key, value from settings where key in ('companyName', 'address', 'phone', 'email', 'logo')`).map((row) => [row.key, row.value as string]));
  return {
    legalName: gst.legalName || general.companyName || 'Vimalnath Sales Corporation',
    tradeName: gst.tradeName,
    gstin: gst.gstin,
    address: gst.address || general.address || '',
    pincode: gst.pincode,
    phone: gst.phone || general.phone || '',
    email: gst.email || general.email || '',
    registrationType: gst.registrationType,
    bankName: gst.bankName,
    bankAccount: gst.bankAccount,
    bankBranchIfsc: gst.bankBranchIfsc,
    declaration: gst.declaration,
    terms: gst.terms,
    jurisdiction: gst.jurisdiction,
    logo: general.logo || null,
  };
}

const unitsOf = async (sql: Db) => new Map((await sql`select code, print from measurement_units`).map((row) => [row.code as string, row.print as string]));

/** A file name a phone keeps readable: "Tax Invoice VSC-26-27-412.pdf". */
const fileName = (title: string, number: string) => `${`${title} ${number}`.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim()}.pdf`;

export type RenderedDocument = { html: string; number: string; title: string; fileName: string; total: number };

/**
 * A tax invoice (or its delivery challan) as a page. Formats of the wrong kind are passed over, so a challan never
 * prints prices and an invoice is never headed as an estimate.
 */
export async function invoiceDocument(sql: Db, id: number, kind: Extract<DocKind, 'invoice' | 'challan'> = 'invoice', templateId?: number | null): Promise<RenderedDocument> {
  const [invoice] = await invoices(sql as Sql, (sql as Sql)`i.id = ${id}`);
  if (!invoice) throw new HTTPException(404, { message: 'That invoice does not exist.' });
  const shop = await shopOf(sql);
  const format = await formatFor(sql, kind, { templateId: templateId ?? (kind === 'invoice' ? invoice.templateId : null), customerId: invoice.customerId });
  const record: DocRecord = {
    number: invoice.number,
    date: invoice.invoiceDate,
    status: invoice.status,
    orderNumber: invoice.orderNumber,
    customerName: invoice.customerName,
    customerGstin: invoice.customerGstin,
    customerPhone: invoice.customerPhone,
    billingAddress: invoice.billingAddress,
    placeOfSupply: invoice.placeOfSupply,
    posCode: invoice.posCode,
    interstate: invoice.interstate,
    sellerGstin: invoice.sellerGstin,
    taxable: invoice.taxable,
    cgst: invoice.cgst,
    sgst: invoice.sgst,
    igst: invoice.igst,
    roundOff: invoice.roundOff,
    total: invoice.total,
    billDiscount: invoice.billDiscount,
    billDiscountPct: invoice.billDiscountPct,
    pricesIncludeGst: invoice.pricesIncludeGst,
    notes: invoice.notes,
    details: invoice.details,
    previousBalance: invoice.previousBalance,
    paid: invoice.paid,
    counter: invoice.source === 'counter',
    dueDate: invoice.dueDate,
    quotationNumber: invoice.quotationNumber,
    items: invoice.items ?? [],
  };
  const html = documentHtml(kind, record, shop, {
    format,
    logo: await mediaUri(sql, format?.logo || shop.logo),
    signature: format?.options.signature === false ? null : await mediaUri(sql, format?.signature),
    units: await unitsOf(sql),
    states: GST_STATES,
  });
  const title = kind === 'challan' ? 'Delivery Challan' : headingOf('invoice', { status: 'posted' }, shop, format).toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
  return { html, number: invoice.number ?? 'Draft', title, fileName: fileName(title, invoice.number ?? 'Draft'), total: invoice.total };
}

/** An order's estimate as a page, headed ESTIMATE (or its estimate format's heading), never as a tax invoice. */
export async function estimateDocument(sql: Db, id: number, templateId?: number | null): Promise<RenderedDocument> {
  const [quote] = await quotations(sql, (sql as Sql)`q.id = ${id}`);
  if (!quote) throw new HTTPException(404, { message: 'That estimate does not exist.' });
  const shop = await shopOf(sql);
  const format = await formatFor(sql, 'estimate', { templateId: templateId ?? quote.templateId, customerId: quote.customerId });
  const record: DocRecord = {
    number: quote.number,
    date: quote.quoteDate,
    status: quote.status === 'cancelled' ? 'cancelled' : 'estimate',
    orderNumber: quote.orderNumber,
    customerName: quote.customerName,
    customerGstin: quote.customerGstin,
    customerPhone: quote.customerPhone,
    billingAddress: quote.billingAddress,
    placeOfSupply: quote.placeOfSupply,
    posCode: quote.posCode,
    interstate: quote.interstate,
    sellerGstin: shop.gstin,
    taxable: quote.taxable,
    cgst: quote.cgst,
    sgst: quote.sgst,
    igst: quote.igst,
    roundOff: quote.roundOff,
    total: quote.total,
    billDiscount: quote.billDiscount,
    billDiscountPct: quote.billDiscountPct,
    pricesIncludeGst: quote.pricesIncludeGst,
    notes: quote.notes,
    details: quote.details,
    validUntil: quote.validUntil,
    items: quote.items ?? [],
  };
  const html = documentHtml('estimate', record, shop, {
    format,
    logo: await mediaUri(sql, format?.logo || shop.logo),
    signature: format?.options.signature === false ? null : await mediaUri(sql, format?.signature),
    units: await unitsOf(sql),
    states: GST_STATES,
  });
  const title = (format?.heading.trim() || 'Estimate').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
  return { html, number: quote.number, title, fileName: fileName(title, quote.number), total: quote.total };
}

/**
 * Whether an app account may open a document: a posted tax invoice for one of its customer's orders or counter bills,
 * or an estimate the shop has sent for one of its orders. Every app account of the same customer counts.
 */
export async function accountMayOpen(sql: Db, deviceId: number, kind: 'invoice' | 'estimate', id: number) {
  const scope = sql`
    me as (
      select d.id as account, coalesce((select merged_into from customers where id = d.customer_id), d.customer_id) as customer
      from app_devices d where d.id = ${deviceId}
    ),
    accounts as (
      select d.id from app_devices d, me
      where d.id = me.account or (me.customer is not null and coalesce((select merged_into from customers where id = d.customer_id), d.customer_id) = me.customer)
    )`;
  const [row] =
    kind === 'invoice'
      ? await sql`
          with ${scope}
          select 1 from sales_invoices i left join orders o on o.id = i.order_id, me
          where i.id = ${id} and i.status = 'posted' and i.return_id is null
            and (o.device_id in (select id from accounts)
              or (i.order_id is null and me.customer is not null and coalesce((select merged_into from customers where id = i.customer_id), i.customer_id) = me.customer))`
      : await sql`
          with ${scope}
          select 1 from quotations q join orders o on o.id = q.order_id
          where q.id = ${id} and q.kind = 'estimate' and q.status in ('sent', 'accepted', 'converted') and o.device_id in (select id from accounts)`;
  return Boolean(row);
}
