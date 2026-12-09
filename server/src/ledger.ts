import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';

import { BILL_PAYMENT_METHODS, recordBillPayment, voidBillPayment } from './billing.ts';
import { gstSettings, indiaDay, r2 } from './gst.ts';
import { cancelOrderPayment, recordOrderPayments } from './orders.ts';
import { cancelSupplierPayment, Day, Id, recordSupplierPayment, rupees, Text } from './purchases.ts';
import { only, type Env } from './staff.ts';
import { jsonBody, parse } from './validate.ts';

/**
 * The Ledger: an account statement for every customer and supplier, built from what is already on record, so nothing is
 * entered twice and the ledger can never disagree with the bills, payments and returns it is made of.
 *
 * Customer (Dr = they owe more, Cr = they owe less; balance = debits − credits, "Dr" while they owe the shop):
 *   Dr  an order's bill, from placing through delivery (the bill staff set, else its total), on its tax invoice's date
 *       once posted, else the day placed; a posted counter bill on its date.
 *   Cr  every payment received against an order or a counter bill (cash, UPI, bank, cheque, card, other).
 *   Cr  a return's value given back as store credit, or set against another order. Spending that credit, or the order
 *       payment the setting-against made, is the credit being used, not new money, so it is not posted again.
 *   Cr + Dr  a return refunded in money: the credit for the goods back, and the money paid out. Goods exchanged for
 *       dearer ones: the difference charged, and the money collected.
 *   Dr/Cr opening balances and journal adjustments made in the Ledger.
 *   Reversals: a counter bill cancelled after posting, a payment removed (orders) or voided (counter bills), an
 *       adjustment cancelled: the entry stays on its day and its reversal is posted on the day it was undone.
 *
 * Supplier (Cr = the shop owes more, Dr = owes less; balance = credits − debits, "Cr" while the shop owes them):
 *   Cr  the supplier's opening balance; each received purchase bill on its bill date.
 *   Dr  each payment to them; their credit note for goods sent back.
 *   Cr  money they refund for goods sent back.
 *   Dr/Cr adjustments made in the Ledger. Reversals as for customers (a received bill cancelled, a payment removed).
 *
 * The supplier balance equals Purchases' "outstanding" (plus Ledger adjustments). A customer's balance equals what the
 * customer owes on their bills (plus adjustments), less store credit they hold unspent and any payment beyond a bill.
 */

export type Party = 'customer' | 'supplier';

export type LedgerLine = {
  ref: string;
  date: string;
  voucher: string;
  type: string;
  particulars: string;
  debit: number;
  credit: number;
  /** After this line, in the party's own direction: positive = the customer owes / the shop owes the supplier. */
  balance: number;
  link?: string;
  method?: string;
  by?: string;
};

export type OpenItem = { ref: string; voucher: string; date: string; due: string | null; amount: number; remaining: number; link?: string; kind: 'order' | 'bill' | 'purchase' | 'other'; id?: string };

export type Ageing = { notDue: number; d0_30: number; d31_60: number; d61_90: number; d90: number; overdue: number; advance: number };

const METHOD_LABEL: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', card: 'Card', other: 'Other', original: 'Original payment method' };
/** Orders the customer owes for, as everywhere else: from placing through delivery. */
const BILLED = ['placed', 'confirmed', 'packed', 'dispatched', 'delivered'];

const DAY_MS = 86_400_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const sum = (values: number[]) => r2(values.reduce((total, value) => total + value, 0));

/** The Indian financial year a day falls in: 1 April to 31 March. */
export function financialYear(day: string) {
  const year = Number(day.slice(0, 4));
  const start = day.slice(5) >= '04-01' ? year : year - 1;
  return { from: `${start}-04-01`, to: `${start + 1}-03-31`, label: `${start}-${String((start + 1) % 100).padStart(2, '0')}` };
}

type RawLine = {
  party_id: number;
  day: string;
  at: Date | null;
  sort: number;
  ref: string;
  voucher: string;
  type: string;
  against: string | null;
  method: string | null;
  note: string | null;
  by: string | null;
  debit: number;
  credit: number;
  link: string | null;
};

/**
 * Every customer ledger line, for all customers (merged records count as the record they were merged into). Columns as
 * RawLine. `day` is text (YYYY-MM-DD).
 */
const customerLines = (sql: Sql | TransactionSql) => sql`
  with own as (
    select d.id as device, coalesce(cu.merged_into, cu.id) as customer
    from app_devices d join customers cu on cu.id = d.customer_id
  ),
  raw as (
    -- Orders' bills.
    select own.customer as party_id, coalesce(inv.invoice_date, (o.placed_at at time zone 'Asia/Kolkata')::date) as day, o.placed_at as at, 1 as sort,
      'order:' || o.id as ref, coalesce(inv.number, o.number) as voucher, 'sale' as type, o.number as against, null::text as method, null::text as note, null::text as by,
      coalesce(o.bill_amount, o.total)::numeric as debit, 0::numeric as credit, '/orders/' || o.id as link
    from orders o join own on own.device = o.device_id
    left join lateral (
      select i.number, i.invoice_date from sales_invoices i where i.order_id = o.id and i.status = 'posted' and i.return_id is null order by i.id desc limit 1
    ) inv on true
    where o.status in ${sql(BILLED)} and coalesce(o.bill_amount, o.total) > 0
    union all
    -- Counter bills posted (and those cancelled after posting, with their reversal below).
    select coalesce(cu.merged_into, cu.id), i.invoice_date, i.created_at, 1, 'bill:' || i.id, i.number, 'sale', null, null, null, null,
      i.total, 0, '/billing/' || i.id
    from sales_invoices i join customers cu on cu.id = i.customer_id
    where i.order_id is null and i.return_id is null and i.number is not null and (i.status = 'posted' or (i.status = 'cancelled' and i.cancelled_at is not null))
    union all
    select coalesce(cu.merged_into, cu.id), (i.cancelled_at at time zone 'Asia/Kolkata')::date, i.cancelled_at, 4, 'bill-cancel:' || i.id, i.number, 'sale_cancelled', null, null, null, i.cancelled_by,
      0, i.total, '/billing/' || i.id
    from sales_invoices i join customers cu on cu.id = i.customer_id
    where i.order_id is null and i.return_id is null and i.number is not null and i.status = 'cancelled' and i.cancelled_at is not null
    union all
    -- Payments against orders (any order: money received is money received). Return and store-credit settlements are
    -- the return's credit being used, posted with the return below.
    select own.customer, p.paid_on, p.created_at, 3, 'op:' || p.id, 'OP-' || p.id, 'payment', o.number, p.method, nullif(p.note, ''), p.by,
      0, p.amount, '/orders/' || o.id
    from order_payments p join orders o on o.id = p.order_id join own on own.device = o.device_id
    where p.method not in ('return', 'store_credit')
    union all
    -- Order payments removed as mistakes: the payment, and its reversal on the day it was removed.
    select coalesce(cu.merged_into, cu.id), pc.paid_on, pc.recorded_at, 3, 'op:' || pc.payment_id, 'OP-' || pc.payment_id, 'payment', nullif(pc.against, ''), pc.method, nullif(pc.note, ''), pc.recorded_by,
      0, pc.amount, null
    from payment_cancellations pc join customers cu on cu.id = pc.customer_id
    where pc.kind = 'order' and pc.method not in ('return', 'store_credit')
    union all
    select coalesce(cu.merged_into, cu.id), (pc.cancelled_at at time zone 'Asia/Kolkata')::date, pc.cancelled_at, 4, 'op-cancel:' || pc.payment_id, 'OP-' || pc.payment_id, 'payment_cancelled',
      nullif(pc.against, ''), pc.method, nullif(pc.reason, ''), pc.cancelled_by, pc.amount, 0, null
    from payment_cancellations pc join customers cu on cu.id = pc.customer_id
    where pc.kind = 'order' and pc.method not in ('return', 'store_credit')
    union all
    -- Payments against counter bills (an advance on a draft too), and voided ones' reversals.
    select coalesce(cu.merged_into, cu.id), p.paid_on, p.created_at, 3, 'bp:' || p.id, 'BP-' || p.id, 'payment', coalesce(i.number, 'advance'), p.method,
      nullif(concat_ws(' · ', nullif(p.reference, ''), nullif(p.note, '')), ''), p.by, 0, p.amount, '/billing/' || i.id
    from invoice_payments p join sales_invoices i on i.id = p.invoice_id join customers cu on cu.id = i.customer_id
    where i.order_id is null and i.return_id is null
    union all
    select coalesce(cu.merged_into, cu.id), (p.voided_at at time zone 'Asia/Kolkata')::date, p.voided_at, 4, 'bp-void:' || p.id, 'BP-' || p.id, 'payment_cancelled', coalesce(i.number, 'advance'), p.method,
      nullif(p.void_reason, ''), p.voided_by, p.amount, 0, '/billing/' || i.id
    from invoice_payments p join sales_invoices i on i.id = p.invoice_id join customers cu on cu.id = i.customer_id
    where i.order_id is null and i.return_id is null and p.voided_at is not null
    union all
    -- Returns, from the money settled on them.
    select own.customer, coalesce(t.paid_on, (t.completed_at at time zone 'Asia/Kolkata')::date), t.completed_at, 2, 'rt:' || t.id, r.number,
      case when t.direction = 'in' then 'exchange' else 'return' end,
      case when t.method = 'adjustment' then (select number from orders where id = t.order_id) when t.method = 'store_credit' then 'store credit' else o.number end,
      t.method, nullif(t.note, ''), t.completed_by,
      case when t.direction = 'in' then t.amount else 0 end, case when t.direction = 'out' then t.amount else 0 end, '/returns/' || r.id
    from refund_transactions t join sales_returns r on r.id = t.return_id join orders o on o.id = r.order_id join own on own.device = o.device_id
    where t.status = 'completed'
    union all
    -- The money side of a return paid out, or of an exchange's difference collected.
    select own.customer, coalesce(t.paid_on, (t.completed_at at time zone 'Asia/Kolkata')::date), t.completed_at, 3, 'rt-money:' || t.id, r.number,
      case when t.direction = 'in' then 'payment' else 'refund' end, r.number, t.method, nullif(t.reference, ''), t.completed_by,
      case when t.direction = 'out' then t.amount else 0 end, case when t.direction = 'in' then t.amount else 0 end, '/returns/' || r.id
    from refund_transactions t join sales_returns r on r.id = t.return_id join orders o on o.id = r.order_id join own on own.device = o.device_id
    where t.status = 'completed' and t.method not in ('adjustment', 'store_credit')
    union all
    -- Opening balances and journal adjustments, and the reversal of a cancelled one.
    select coalesce(cu.merged_into, cu.id), a.entry_date, a.created_at, case when a.kind = 'opening' then 0 else 5 end, 'adj:' || a.id,
      case when a.kind = 'opening' then 'OB-' else 'JV-' end || a.id, a.kind, null, null, nullif(a.note, ''), a.created_by, a.debit, a.credit, null
    from ledger_adjustments a join customers cu on cu.id = a.customer_id
    where a.party = 'customer'
    union all
    select coalesce(cu.merged_into, cu.id), (a.cancelled_at at time zone 'Asia/Kolkata')::date, a.cancelled_at, 5, 'adj-cancel:' || a.id,
      case when a.kind = 'opening' then 'OB-' else 'JV-' end || a.id, 'adjustment_cancelled', null, null, nullif(a.cancel_reason, ''), a.cancelled_by, a.credit, a.debit, null
    from ledger_adjustments a join customers cu on cu.id = a.customer_id
    where a.party = 'customer' and a.cancelled_at is not null
  )
  select party_id, to_char(day, 'YYYY-MM-DD') as day, at, sort, ref, voucher, type, against, method, note, by, debit::float8 as debit, credit::float8 as credit, link from raw`;

/** Every supplier ledger line, for all suppliers. Columns as RawLine. */
const supplierLines = (sql: Sql | TransactionSql) => sql`
  with raw as (
    select s.id as party_id, (s.created_at at time zone 'Asia/Kolkata')::date as day, s.created_at as at, 0 as sort, 'opening:' || s.id as ref, 'Opening' as voucher,
      'opening' as type, null::text as against, null::text as method, null::text as note, null::text as by,
      greatest(0, -s.opening_balance)::numeric as debit, greatest(0, s.opening_balance)::numeric as credit, '/suppliers' as link
    from suppliers s where s.opening_balance <> 0
    union all
    -- Purchase bills received (and those cancelled after receiving, with their reversal).
    select p.supplier_id, p.bill_date, p.received_at, 1, 'purchase:' || p.id, p.number, 'purchase', nullif(p.supplier_invoice, ''), null, null, p.received_by,
      0, p.total, '/purchases/' || p.id
    from purchases p where p.status = 'received' or (p.status = 'cancelled' and p.received_at is not null)
    union all
    select p.supplier_id, (p.cancelled_at at time zone 'Asia/Kolkata')::date, p.cancelled_at, 4, 'purchase-cancel:' || p.id, p.number, 'purchase_cancelled', nullif(p.supplier_invoice, ''), null, null, p.cancelled_by,
      p.total, 0, '/purchases/' || p.id
    from purchases p where p.status = 'cancelled' and p.received_at is not null and p.cancelled_at is not null
    union all
    select sp.supplier_id, sp.paid_on, sp.created_at, 3, 'sp:' || sp.id, 'SP-' || sp.id, 'payment', coalesce(p.number, 'on account'), sp.method, nullif(sp.note, ''), sp.by,
      sp.amount, 0, '/suppliers'
    from supplier_payments sp left join purchases p on p.id = sp.purchase_id
    union all
    select pc.supplier_id, pc.paid_on, pc.recorded_at, 3, 'sp:' || pc.payment_id, 'SP-' || pc.payment_id, 'payment', coalesce(nullif(pc.against, ''), 'on account'), pc.method, nullif(pc.note, ''), pc.recorded_by,
      pc.amount, 0, null
    from payment_cancellations pc where pc.kind = 'supplier'
    union all
    select pc.supplier_id, (pc.cancelled_at at time zone 'Asia/Kolkata')::date, pc.cancelled_at, 4, 'sp-cancel:' || pc.payment_id, 'SP-' || pc.payment_id, 'payment_cancelled',
      coalesce(nullif(pc.against, ''), 'on account'), pc.method, nullif(pc.reason, ''), pc.cancelled_by, 0, pc.amount, null
    from payment_cancellations pc where pc.kind = 'supplier'
    union all
    -- Goods sent back: the supplier's credit note lowers what the shop owes; money they refund puts it back.
    select sr.supplier_id, coalesce(sr.credit_note_date, sr.return_date), sr.updated_at, 2, 'sr:' || sr.id, sr.number, 'debit_note',
      nullif(sr.credit_note_number, ''), null, null, null, sr.credit_note_amount, 0, '/supplier-returns/' || sr.id
    from supplier_returns sr where sr.status in ('credited', 'settled', 'closed') and coalesce(sr.credit_note_amount, 0) > 0
    union all
    select sr.supplier_id, coalesce(sr.refunded_on, sr.return_date), sr.updated_at, 3, 'sr-refund:' || sr.id, sr.number, 'refund_received',
      nullif(sr.refund_reference, ''), sr.refund_method, null, null, 0, sr.refund_amount, '/supplier-returns/' || sr.id
    from supplier_returns sr where sr.settlement = 'refund' and sr.status in ('settled', 'closed') and coalesce(sr.refund_amount, 0) > 0
    union all
    select a.supplier_id, a.entry_date, a.created_at, case when a.kind = 'opening' then 0 else 5 end, 'adj:' || a.id,
      case when a.kind = 'opening' then 'OB-' else 'JV-' end || a.id, a.kind, null, null, nullif(a.note, ''), a.created_by, a.debit, a.credit, null
    from ledger_adjustments a where a.party = 'supplier'
    union all
    select a.supplier_id, (a.cancelled_at at time zone 'Asia/Kolkata')::date, a.cancelled_at, 5, 'adj-cancel:' || a.id,
      case when a.kind = 'opening' then 'OB-' else 'JV-' end || a.id, 'adjustment_cancelled', null, null, nullif(a.cancel_reason, ''), a.cancelled_by, a.credit, a.debit, null
    from ledger_adjustments a where a.party = 'supplier' and a.cancelled_at is not null
  )
  select party_id, to_char(day, 'YYYY-MM-DD') as day, at, sort, ref, voucher, type, against, method, note, by, debit::float8 as debit, credit::float8 as credit, link from raw`;

const linesOf = (sql: Sql | TransactionSql, party: Party) => (party === 'customer' ? customerLines(sql) : supplierLines(sql));

/** What a line says, in words, from its type and details. */
export function particulars(party: Party, line: Pick<RawLine, 'type' | 'against' | 'method' | 'note'>) {
  const how = line.method ? METHOD_LABEL[line.method] ?? line.method : '';
  const against = line.against ?? '';
  const note = line.note ? ` · ${line.note}` : '';
  const words: Record<string, string> = {
    sale: party === 'customer' && against ? `Sale · order ${against}` : 'Sale · counter bill',
    sale_cancelled: 'Bill cancelled (reversal)',
    payment: `Payment ${party === 'customer' ? 'received' : 'made'} · ${how}${against ? ` · against ${against}` : ''}`,
    payment_cancelled: `Payment ${party === 'customer' ? 'received' : 'made'} cancelled · ${how}${against ? ` · ${against}` : ''} (reversal)`,
    return:
      line.method === 'adjustment'
        ? `Sales return · set against order ${against}`
        : line.method === 'store_credit'
          ? 'Sales return · held as store credit'
          : `Sales return · order ${against}`,
    exchange: `Exchange · difference charged · order ${against}`,
    refund: `Refund paid · ${how}`,
    opening: 'Opening balance',
    journal: 'Adjustment',
    adjustment_cancelled: 'Adjustment cancelled (reversal)',
    purchase: `Purchase bill${against ? ` · supplier bill ${against}` : ''}`,
    purchase_cancelled: `Purchase bill cancelled${against ? ` · ${against}` : ''} (reversal)`,
    debit_note: `Goods returned · credit note${against ? ` ${against}` : ''}`,
    refund_received: `Refund received · ${how}${against ? ` · ${against}` : ''}`,
  };
  return `${words[line.type] ?? line.type}${note}`;
}

/** Debits raise a customer's balance; credits raise a supplier's. */
const signed = (party: Party, debit: number, credit: number) => (party === 'customer' ? debit - credit : credit - debit);

/** Lines in order: by day, then openings, bills, returns, payments, reversals, adjustments, then when entered. */
const byPosting = (a: RawLine, b: RawLine) =>
  a.day.localeCompare(b.day) || a.sort - b.sort || (a.at ? +new Date(a.at) : 0) - (b.at ? +new Date(b.at) : 0) || a.ref.localeCompare(b.ref);

/**
 * Open bills, with what is left on each after its own payments, and when each is due. Credit not tied to a bill (an
 * advance, store credit, a credit note, an adjustment) is taken off the oldest first, in age().
 */
async function openItems(sql: Sql | TransactionSql, party: Party, partyId?: number) {
  const one = (column: string) => (partyId === undefined ? sql`true` : sql`${sql(column)} = ${partyId}`);
  if (party === 'customer') {
    const [credit] = await sql`select value from settings where key = 'creditDays'`;
    const creditDays = /^\d{1,3}$/.test(credit?.value ?? '') ? Number(credit!.value) : 30;
    return sql`
      with own as (
        select d.id as device, coalesce(cu.merged_into, cu.id) as customer from app_devices d join customers cu on cu.id = d.customer_id
      )
      select * from (
        select own.customer as party_id, 'order:' || o.id as ref, o.id::text as id, 'order' as kind,
          coalesce((select i.number from sales_invoices i where i.order_id = o.id and i.status = 'posted' and i.return_id is null order by i.id desc limit 1), o.number) as voucher,
          to_char((o.placed_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as date,
          case when o.status = 'delivered' then to_char(((select max(e.at) from order_events e where e.order_id = o.id and e.status = 'delivered') at time zone 'Asia/Kolkata')::date
            + case when o.payment_terms = 'cash' then 0 else ${creditDays}::int end, 'YYYY-MM-DD') end as due,
          coalesce(o.bill_amount, o.total)::float8 as amount,
          greatest(0, coalesce(o.bill_amount, o.total) - coalesce((select sum(p.amount) from order_payments p where p.order_id = o.id), 0))::float8 as remaining,
          '/orders/' || o.id as link
        from orders o join own on own.device = o.device_id
        where o.status in ${sql(BILLED)} and coalesce(o.bill_amount, o.total) > 0
        union all
        select coalesce(cu.merged_into, cu.id), 'bill:' || i.id, i.id::text, 'bill', i.number, to_char(i.invoice_date, 'YYYY-MM-DD'),
          to_char(coalesce(i.due_date, i.invoice_date), 'YYYY-MM-DD'), i.total::float8,
          greatest(0, i.total - coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id and p.voided_at is null), 0))::float8,
          '/billing/' || i.id
        from sales_invoices i join customers cu on cu.id = i.customer_id
        where i.order_id is null and i.return_id is null and i.status = 'posted'
        union all
        select coalesce(cu.merged_into, cu.id), 'adj:' || a.id, a.id::text, 'other', case when a.kind = 'opening' then 'OB-' else 'JV-' end || a.id,
          to_char(a.entry_date, 'YYYY-MM-DD'), to_char(a.entry_date, 'YYYY-MM-DD'), a.debit::float8, a.debit::float8, null
        from ledger_adjustments a join customers cu on cu.id = a.customer_id
        where a.party = 'customer' and a.cancelled_at is null and a.debit > 0
        union all
        -- An exchange's difference charged is owed until collected; its collection is a credit like any other.
        select own.customer, 'rt:' || t.id, t.id::text, 'other', r.number, to_char(coalesce(t.paid_on, (t.completed_at at time zone 'Asia/Kolkata')::date), 'YYYY-MM-DD'),
          to_char(coalesce(t.paid_on, (t.completed_at at time zone 'Asia/Kolkata')::date), 'YYYY-MM-DD'), t.amount::float8, t.amount::float8, '/returns/' || r.id
        from refund_transactions t join sales_returns r on r.id = t.return_id join orders o on o.id = r.order_id join own on own.device = o.device_id
        where t.status = 'completed' and t.direction = 'in'
        union all
        -- A refund paid out in money is a debit; its return's credit (posted with it) is the matching credit.
        select own.customer, 'rt-money:' || t.id, t.id::text, 'other', r.number, to_char(coalesce(t.paid_on, (t.completed_at at time zone 'Asia/Kolkata')::date), 'YYYY-MM-DD'),
          to_char(coalesce(t.paid_on, (t.completed_at at time zone 'Asia/Kolkata')::date), 'YYYY-MM-DD'), t.amount::float8, t.amount::float8, '/returns/' || r.id
        from refund_transactions t join sales_returns r on r.id = t.return_id join orders o on o.id = r.order_id join own on own.device = o.device_id
        where t.status = 'completed' and t.direction = 'out' and t.method not in ('adjustment', 'store_credit')
      ) items where ${one('party_id')}`;
  }
  return sql`
    select * from (
      select s.id as party_id, 'opening:' || s.id as ref, null::text as id, 'other' as kind, 'Opening' as voucher,
        to_char((s.created_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as date, to_char((s.created_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as due,
        s.opening_balance::float8 as amount, s.opening_balance::float8 as remaining, null as link
      from suppliers s where s.opening_balance > 0
      union all
      select p.supplier_id, 'purchase:' || p.id, p.id::text, 'purchase', p.number, to_char(p.bill_date, 'YYYY-MM-DD'),
        to_char(p.bill_date + coalesce(s.payment_days, 0), 'YYYY-MM-DD'), p.total::float8,
        greatest(0, p.total - coalesce((select sum(sp.amount) from supplier_payments sp where sp.purchase_id = p.id), 0))::float8, '/purchases/' || p.id
      from purchases p join suppliers s on s.id = p.supplier_id where p.status = 'received'
      union all
      select a.supplier_id, 'adj:' || a.id, a.id::text, 'other', case when a.kind = 'opening' then 'OB-' else 'JV-' end || a.id,
        to_char(a.entry_date, 'YYYY-MM-DD'), to_char(a.entry_date, 'YYYY-MM-DD'), a.credit::float8, a.credit::float8, null
      from ledger_adjustments a where a.party = 'supplier' and a.cancelled_at is null and a.credit > 0
      union all
      select sr.supplier_id, 'sr-refund:' || sr.id, sr.id::text, 'other', sr.number, to_char(coalesce(sr.refunded_on, sr.return_date), 'YYYY-MM-DD'),
        to_char(coalesce(sr.refunded_on, sr.return_date), 'YYYY-MM-DD'), sr.refund_amount::float8, sr.refund_amount::float8, '/supplier-returns/' || sr.id
      from supplier_returns sr where sr.settlement = 'refund' and sr.status in ('settled', 'closed') and coalesce(sr.refund_amount, 0) > 0
    ) items where ${one('party_id')}`;
}

type OpenRow = { party_id: number; ref: string; id: string | null; kind: OpenItem['kind']; voucher: string; date: string; due: string | null; amount: number; remaining: number; link: string | null };

/**
 * Ageing as of a day, from each open bill's due date (a bill without one yet, e.g. an order not delivered, is not due).
 * Credit not tied to a bill — the difference between the bills' remainders and the balance — is taken off the oldest
 * bills first. The buckets always add up to the balance (or to nothing, with the excess as an advance).
 */
export function age(rows: OpenRow[], balance: number, asOf: string): { items: OpenItem[]; ageing: Ageing } {
  const items = rows
    .map((row) => ({ ...row, remaining: r2(row.remaining) }))
    .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
  let pool = r2(sum(items.map((item) => item.remaining)) - balance);
  for (const item of items) {
    if (pool <= 0) break;
    const take = Math.min(pool, item.remaining);
    item.remaining = r2(item.remaining - take);
    pool = r2(pool - take);
  }
  const open: OpenItem[] = items
    .filter((item) => item.remaining > 0)
    .map((item) => ({
      ref: item.ref,
      ...(item.id ? { id: item.id } : null),
      kind: item.kind,
      voucher: item.voucher,
      date: item.date,
      due: item.due,
      amount: r2(item.amount),
      remaining: item.remaining,
      ...(item.link ? { link: item.link } : null),
    }));
  // More owed than the bills explain (e.g. a refund paid beyond a return): due now.
  if (pool < 0) open.push({ ref: 'unmatched', kind: 'other', voucher: '—', date: asOf, due: asOf, amount: -pool, remaining: -pool });
  const ageing: Ageing = { notDue: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90: 0, overdue: 0, advance: pool > 0 ? pool : 0 };
  for (const item of open) {
    const late = item.due ? daysBetween(item.due, asOf) : -1;
    const bucket: keyof Ageing = late < 0 ? 'notDue' : late <= 30 ? 'd0_30' : late <= 60 ? 'd31_60' : late <= 90 ? 'd61_90' : 'd90';
    ageing[bucket] = r2(ageing[bucket] + item.remaining);
    if (late > 0) ageing.overdue = r2(ageing.overdue + item.remaining);
  }
  return { items: open, ageing };
}

type Account = {
  party: Party;
  id: number;
  name: string;
  phone: string;
  gstin: string;
  address: string;
  closed: boolean;
  debit: number;
  credit: number;
  balance: number;
  lastEntry: string | null;
  ageing: Ageing;
};

/** Every account of one kind with its totals and ageing as of a day (lines after it don't count). */
export async function accounts(sql: Sql | TransactionSql, party: Party, asOf = indiaDay(), only?: number): Promise<Account[]> {
  const people =
    party === 'customer'
      ? await sql`
          select cu.id, cu.name, coalesce(nullif(cu.phone, ''), (select coalesce(nullif(d.phone, ''), d.login) from app_devices d where d.customer_id = cu.id order by d.id limit 1), '') as phone,
            cu.gstin, concat_ws(', ', nullif(cu.billing_address, ''), nullif(concat_ws(' ', nullif(cu.state, ''), nullif(cu.pincode, '')), '')) as address, cu.ledger_closed as closed
          from customers cu where cu.merged_into is null ${only === undefined ? sql`` : sql`and cu.id = ${only}`}`
      : await sql`
          select s.id, s.name, s.phone, s.gstin, concat_ws(', ', nullif(s.address, ''), nullif(s.state, '')) as address, s.archived as closed
          from suppliers s ${only === undefined ? sql`` : sql`where s.id = ${only}`}`;
  const [totals, open] = await Promise.all([
    sql`
      select party_id, sum(debit)::float8 as debit, sum(credit)::float8 as credit, max(day) as last
      from (${linesOf(sql, party)}) lines where day <= ${asOf} ${only === undefined ? sql`` : sql`and party_id = ${only}`}
      group by party_id`,
    openItems(sql, party, only),
  ]);
  const byParty = new Map(totals.map((row) => [row.party_id as number, row]));
  const openBy = new Map<number, OpenRow[]>();
  // Open items dated after the day asked for don't count either.
  for (const row of open as unknown as OpenRow[]) if (row.date <= asOf) openBy.set(row.party_id, [...(openBy.get(row.party_id) ?? []), row]);
  return people.map((person) => {
    const total = byParty.get(person.id as number);
    const debit = r2(Number(total?.debit ?? 0));
    const credit = r2(Number(total?.credit ?? 0));
    const balance = r2(signed(party, debit, credit));
    return {
      party,
      id: person.id as number,
      name: person.name as string,
      phone: (person.phone as string) ?? '',
      gstin: (person.gstin as string) ?? '',
      address: (person.address as string) ?? '',
      closed: Boolean(person.closed),
      debit,
      credit,
      balance,
      lastEntry: (total?.last as string | undefined) ?? null,
      ageing: age(openBy.get(person.id as number) ?? [], balance, asOf).ageing,
    };
  });
}

/** One account's statement for a period: the balance brought forward, each line with the running balance, and the totals. */
export async function statement(sql: Sql | TransactionSql, party: Party, id: number, from: string, to: string) {
  const [account] = await accounts(sql, party, to, id);
  if (!account) throw new HTTPException(404, { message: party === 'customer' ? 'That customer does not exist.' : 'That supplier does not exist.' });
  const [rows, open] = await Promise.all([
    sql<RawLine[]>`select * from (${linesOf(sql, party)}) lines where party_id = ${id} and day <= ${to}`,
    openItems(sql, party, id),
  ]);
  const ordered = [...rows].sort(byPosting);
  const before = ordered.filter((row) => row.day < from);
  const opening = r2(sum(before.map((row) => signed(party, row.debit, row.credit))));
  let balance = opening;
  const lines: LedgerLine[] = ordered
    .filter((row) => row.day >= from)
    .map((row) => {
      balance = r2(balance + signed(party, row.debit, row.credit));
      return {
        ref: row.ref,
        date: row.day,
        voucher: row.voucher,
        type: row.type,
        particulars: particulars(party, row),
        debit: r2(row.debit),
        credit: r2(row.credit),
        balance,
        ...(row.link ? { link: row.link } : null),
        ...(row.method ? { method: row.method } : null),
        ...(row.by ? { by: row.by } : null),
      };
    });
  const { items, ageing } = age((open as unknown as OpenRow[]).filter((row) => row.date <= to), account.balance, to);
  return {
    account,
    from,
    to,
    opening,
    lines,
    totals: { debit: sum(lines.map((line) => line.debit)), credit: sum(lines.map((line) => line.credit)) },
    closing: balance,
    openItems: items,
    ageing,
  };
}

/** The ledger's own record of what was done in it, in the activity log, written in the same transaction as the change. */
const audit = (tx: TransactionSql, staff: { id: number; name: string }, summary: string, to: string, after?: unknown) =>
  tx`insert into activity_log ${tx({ staff_id: staff.id, by: staff.name, area: 'ledger', summary: summary.slice(0, 300), to_path: to, before: null, after: after === undefined ? null : (tx.json(after as never) as never) })}`;

/** A form's key, taken once: pressing Save twice, or a retry after a lost answer, records the payment once. */
async function takeKey(tx: TransactionSql, key: string, by: string) {
  const [row] = await tx`insert into ledger_requests ${tx({ key, created_by: by })} on conflict (key) do nothing returning key`;
  if (!row) throw new HTTPException(409, { message: 'This was already saved. Reload to see it.' });
}

const Paise = z
  .number('Enter the amount in rupees.')
  .positive('Enter an amount above ₹0.')
  .max(1_000_000_000, 'Enter ₹100 crore or less.')
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, 'Use rupees and paise, e.g. 125.50.');
const Key = z.string().trim().min(8).max(100);
const Period = z.object({
  from: Day('start day').optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const range = (query: Record<string, string>) => {
  const { from, to } = parse(Period, query);
  const end = to ?? indiaDay();
  const start = from ?? financialYear(end).from;
  if (start > end) throw new HTTPException(400, { message: 'The start day is after the end day.' });
  return { from: start, to: end };
};

/**
 * A payment received from a customer, split across their open bills: as staff choose, or the oldest first. An amount
 * beyond what the bills owe is refused (it has nowhere to be recorded as a payment); record it as an adjustment.
 */
const Receipt = z.object({
  key: Key,
  amount: Paise,
  method: z.enum(['cash', 'upi', 'bank', 'cheque', 'card', 'other'], 'Choose how they paid.'),
  paidOn: Day('day it was paid'),
  reference: Text(100).default(''),
  note: Text(300).default(''),
  allocations: z
    .array(z.object({ kind: z.enum(['order', 'bill']), id: Id, amount: Paise }))
    .max(200)
    .optional(),
  // Set when staff have seen the warning that the same payment was just recorded and want it anyway.
  confirmDuplicate: z.boolean().default(false),
});

const SupplierPay = z.object({
  key: Key,
  amount: Paise,
  method: z.enum(['cash', 'upi', 'bank', 'cheque', 'other'], 'Choose how it was paid.'),
  paidOn: Day('day it was paid'),
  reference: Text(100).default(''),
  note: Text(300).default(''),
  // Bills it pays; what is left goes on account. Without allocations, the oldest bills first.
  allocations: z
    .array(z.object({ purchaseId: Id, amount: Paise }))
    .max(200)
    .optional(),
  onAccount: z.boolean().default(false),
  confirmDuplicate: z.boolean().default(false),
});

const Adjustment = z.object({
  key: Key,
  party: z.enum(['customer', 'supplier']),
  partyId: Id,
  kind: z.enum(['opening', 'journal']),
  // Customer: debit raises what they owe. Supplier: credit raises what the shop owes.
  side: z.enum(['debit', 'credit'], 'Choose debit or credit.'),
  amount: Paise,
  date: Day('day'),
  note: Text(300).refine((note) => note.length > 0, 'Say what it is for.'),
});

const Reason = z.object({ reason: z.string('Say why.').trim().min(1, 'Say why.').max(300) });

const SETTINGS = { ledgerStatementNote: '', ledgerDefaultPeriod: 'fy' } as const;
const Settings = z.object({
  ledgerStatementNote: Text(500).default(''),
  ledgerDefaultPeriod: z.enum(['fy', 'month', 'quarter', 'all']).default('fy'),
});

const noteWith = (reference: string, note: string) => [reference ? `Ref ${reference}` : '', note].filter(Boolean).join(' · ').slice(0, 300);

/** /v1/admin/ledger, for the Owner and the Accountant. */
export function ledgerRoutes(sql: Sql) {
  const routes = new Hono<Env>();
  routes.use(only('owner', 'accountant'));

  // The dashboard: receivables and payables, overdue, today's and this month's money, the largest balances.
  routes.get('/summary', async (c) => {
    const asOf = indiaDay();
    const [customers, suppliers, money] = await Promise.all([
      accounts(sql, 'customer', asOf),
      accounts(sql, 'supplier', asOf),
      sql`
        select
          coalesce(sum(credit - debit) filter (where type in ('payment', 'payment_cancelled') and day = ${asOf}), 0)::float8 as "receivedToday",
          coalesce(sum(credit - debit) filter (where type in ('payment', 'payment_cancelled') and day >= ${asOf.slice(0, 8) + '01'}), 0)::float8 as "receivedMonth",
          coalesce(sum(debit) filter (where type = 'sale' and day >= ${asOf.slice(0, 8) + '01'}), 0)::float8 as "billedMonth"
        from (${customerLines(sql)}) lines where day <= ${asOf}`,
    ]);
    const [paid] = await sql`
      select coalesce(sum(debit - credit) filter (where type in ('payment', 'payment_cancelled') and day = ${asOf}), 0)::float8 as "paidToday",
        coalesce(sum(debit - credit) filter (where type in ('payment', 'payment_cancelled') and day >= ${asOf.slice(0, 8) + '01'}), 0)::float8 as "paidMonth",
        coalesce(sum(credit) filter (where type = 'purchase' and day >= ${asOf.slice(0, 8) + '01'}), 0)::float8 as "purchasedMonth"
      from (${supplierLines(sql)}) lines where day <= ${asOf}`;
    const bucketTotal = (list: Account[]) => {
      const total: Ageing = { notDue: 0, d0_30: 0, d31_60: 0, d61_90: 0, d90: 0, overdue: 0, advance: 0 };
      for (const account of list) for (const key of Object.keys(total) as (keyof Ageing)[]) total[key] = r2(total[key] + account.ageing[key]);
      return total;
    };
    const top = (list: Account[]) =>
      list
        .filter((account) => account.balance > 0)
        .sort((a, b) => b.balance - a.balance)
        .slice(0, 5)
        .map((account) => ({ id: account.id, name: account.name, balance: account.balance, overdue: account.ageing.overdue }));
    return c.json({
      asOf,
      financialYear: financialYear(asOf),
      receivable: sum(customers.filter((account) => account.balance > 0).map((account) => account.balance)),
      customerAdvances: sum(customers.filter((account) => account.balance < 0).map((account) => -account.balance)),
      payable: sum(suppliers.filter((account) => account.balance > 0).map((account) => account.balance)),
      supplierAdvances: sum(suppliers.filter((account) => account.balance < 0).map((account) => -account.balance)),
      customersOwing: customers.filter((account) => account.balance > 0).length,
      suppliersOwed: suppliers.filter((account) => account.balance > 0).length,
      receivedToday: r2(money[0]!.receivedToday),
      receivedMonth: r2(money[0]!.receivedMonth),
      billedMonth: r2(money[0]!.billedMonth),
      paidToday: r2(paid!.paidToday),
      paidMonth: r2(paid!.paidMonth),
      purchasedMonth: r2(paid!.purchasedMonth),
      customerAgeing: bucketTotal(customers),
      supplierAgeing: bucketTotal(suppliers),
      topDebtors: top(customers),
      topCreditors: top(suppliers),
    });
  });

  // Every customer or supplier account, with balances and ageing; closed ones only when asked for.
  routes.get('/accounts', async (c) => {
    const party = parse(z.enum(['customer', 'supplier']), c.req.query('party') ?? 'customer');
    const asOf = c.req.query('asOf');
    const list = await accounts(sql, party, asOf && /^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf : indiaDay());
    const closed = c.req.query('closed') === '1';
    return c.json(list.filter((account) => closed || !account.closed || account.balance !== 0));
  });

  routes.get('/customers/:id/statement', async (c) => {
    const { from, to } = range(c.req.query());
    return c.json({ ...(await statement(sql, 'customer', parse(Id, c.req.param('id')), from, to)), business: await gstSettings(sql), note: await setting(sql, 'ledgerStatementNote') });
  });
  routes.get('/suppliers/:id/statement', async (c) => {
    const { from, to } = range(c.req.query());
    return c.json({ ...(await statement(sql, 'supplier', parse(Id, c.req.param('id')), from, to)), business: await gstSettings(sql), note: await setting(sql, 'ledgerStatementNote') });
  });

  // Payment received from a customer, split across their bills.
  routes.post('/customers/:id/receipts', jsonBody(Receipt), async (c) => {
    const customerId = parse(Id, c.req.param('id'));
    const input = c.req.valid('json');
    const staff = c.get('staff');
    const result = await sql.begin(async (tx) => {
      const [customer] = await tx`select id, name, merged_into, ledger_closed from customers where id = ${customerId} for update`;
      if (!customer) throw new HTTPException(404, { message: 'That customer does not exist.' });
      if (customer.merged_into) throw new HTTPException(409, { message: 'This customer was merged into another record. Record the payment there.' });
      if (customer.ledger_closed) throw new HTTPException(409, { message: `${customer.name}’s account is closed. Reopen it in Ledger settings first.` });
      await takeKey(tx, input.key, staff.name);
      if (!input.confirmDuplicate) await refuseDuplicate(tx, 'customer', customerId, input.amount, input.paidOn);
      const open = ((await openItems(tx, 'customer', customerId)) as unknown as OpenRow[]).filter((row) => row.kind === 'order' || row.kind === 'bill');
      const remaining = new Map(open.map((row) => [`${row.kind}:${row.id}`, r2(row.remaining)]));
      let allocations: { kind: 'order' | 'bill'; id: number; amount: number }[];
      if (input.allocations?.length) {
        allocations = input.allocations;
        for (const [index, allocation] of allocations.entries()) {
          const left = remaining.get(`${allocation.kind}:${allocation.id}`);
          if (left === undefined) throw new HTTPException(400, { message: 'That bill isn’t one of this customer’s open bills.', cause: { field: `allocations.${index}.id` } });
          if (allocation.amount > left) throw new HTTPException(400, { message: `That is more than the bill still owes (${rupees(left)}).`, cause: { field: `allocations.${index}.amount` } });
          remaining.set(`${allocation.kind}:${allocation.id}`, r2(left - allocation.amount));
        }
        if (r2(sum(allocations.map((allocation) => allocation.amount))) !== r2(input.amount))
          throw new HTTPException(400, { message: `The bills add up to ${rupees(sum(allocations.map((allocation) => allocation.amount)))}, not ${rupees(input.amount)}.`, cause: { field: 'allocations' } });
      } else {
        // The oldest due first; orders are paid in whole rupees, so paise go to a counter bill.
        allocations = [];
        let left = input.amount;
        const queue = open
          .filter((row) => row.remaining > 0)
          .sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
        for (const row of queue) {
          if (left <= 0) break;
          let take = Math.min(left, r2(row.remaining));
          if (row.kind === 'order') take = Math.floor(take);
          if (take <= 0) continue;
          allocations.push({ kind: row.kind as 'order' | 'bill', id: Number(row.id), amount: r2(take) });
          left = r2(left - take);
        }
        if (left > 0) {
          const owed = sum(queue.map((row) => row.remaining));
          throw new HTTPException(400, {
            message:
              owed === 0
                ? `${customer.name} has no open bills. Record money received in advance as an adjustment (credit).`
                : `${customer.name}’s open bills add up to ${rupees(owed)}${Number.isInteger(input.amount) ? '' : ', and orders take whole rupees'}. Record the rest as an adjustment (credit), or choose the bills.`,
            cause: { field: 'amount' },
          });
        }
      }
      const orderPayments = allocations.filter((allocation) => allocation.kind === 'order');
      for (const [index, allocation] of orderPayments.entries())
        if (!Number.isInteger(allocation.amount)) throw new HTTPException(400, { message: 'Orders take whole rupees.', cause: { field: `allocations.${index}.amount` } });
      if (input.method === 'card' && orderPayments.length) throw new HTTPException(400, { message: 'Orders don’t take card payments. Choose bank transfer or other.', cause: { field: 'method' } });
      const note = noteWith(input.reference, input.note);
      const saved: string[] = [];
      if (orderPayments.length) {
        const rows = await recordOrderPayments(
          tx,
          orderPayments.map((allocation) => ({ orderId: allocation.id, amount: allocation.amount, method: input.method as 'cash' | 'upi' | 'bank' | 'cheque' | 'other', paidOn: input.paidOn, note })),
          staff,
        );
        saved.push(...rows.map((row) => `OP-${row.id}`));
      }
      for (const allocation of allocations.filter((allocation) => allocation.kind === 'bill')) {
        const id = await recordBillPayment(tx, allocation.id, { amount: allocation.amount, method: input.method as (typeof BILL_PAYMENT_METHODS)[number], paidOn: input.paidOn, reference: input.reference, note: input.note }, staff);
        saved.push(`BP-${id}`);
      }
      await audit(tx, staff, `Payment of ${rupees(input.amount)} received from ${customer.name} (${METHOD_LABEL[input.method]}), vouchers ${saved.join(', ')}`, `/ledger/customers/${customerId}`, { allocations });
      return { vouchers: saved, allocations };
    });
    return c.json(result, 201);
  });

  // Payment made to a supplier: against their bills (as staff choose, or the oldest first), the rest on account.
  routes.post('/suppliers/:id/payments', jsonBody(SupplierPay), async (c) => {
    const supplierId = parse(Id, c.req.param('id'));
    const input = c.req.valid('json');
    const staff = c.get('staff');
    const result = await sql.begin(async (tx) => {
      const [supplier] = await tx`select id, name from suppliers where id = ${supplierId} for update`;
      if (!supplier) throw new HTTPException(404, { message: 'That supplier does not exist.' });
      await takeKey(tx, input.key, staff.name);
      if (!input.confirmDuplicate) await refuseDuplicate(tx, 'supplier', supplierId, input.amount, input.paidOn);
      const open = ((await openItems(tx, 'supplier', supplierId)) as unknown as OpenRow[]).filter((row) => row.kind === 'purchase');
      let allocations: { purchaseId: number | null; amount: number }[];
      if (input.allocations?.length) {
        allocations = input.allocations.map((allocation) => ({ purchaseId: allocation.purchaseId, amount: allocation.amount }));
        const total = sum(allocations.map((allocation) => allocation.amount));
        if (total > input.amount) throw new HTTPException(400, { message: `The bills add up to ${rupees(total)}, more than ${rupees(input.amount)}.`, cause: { field: 'allocations' } });
        if (total < input.amount) allocations.push({ purchaseId: null, amount: r2(input.amount - total) });
      } else if (input.onAccount) {
        allocations = [{ purchaseId: null, amount: input.amount }];
      } else {
        allocations = [];
        let left = input.amount;
        for (const row of open.filter((row) => row.remaining > 0).sort((a, b) => (a.due ?? '').localeCompare(b.due ?? '') || a.date.localeCompare(b.date))) {
          if (left <= 0) break;
          const take = r2(Math.min(left, row.remaining));
          allocations.push({ purchaseId: Number(row.id), amount: take });
          left = r2(left - take);
        }
        if (left > 0) allocations.push({ purchaseId: null, amount: left });
      }
      const saved: string[] = [];
      for (const allocation of allocations) {
        const id = await recordSupplierPayment(tx, supplierId, { purchaseId: allocation.purchaseId, amount: allocation.amount, method: input.method, paidOn: input.paidOn, note: noteWith(input.reference, input.note) }, staff.name);
        saved.push(`SP-${id}`);
      }
      await audit(tx, staff, `Payment of ${rupees(input.amount)} made to ${supplier.name} (${METHOD_LABEL[input.method]}), vouchers ${saved.join(', ')}`, `/ledger/suppliers/${supplierId}`, { allocations });
      return { vouchers: saved, allocations };
    });
    return c.json(result, 201);
  });

  // A payment cancelled: an order or supplier payment is removed (a copy kept), a counter bill's is voided. Either way
  // the ledger shows it and its reversal.
  routes.post('/payments/cancel', jsonBody(z.object({ voucher: z.string().regex(/^(OP|BP|SP)-\d{1,10}$/, 'That is not a payment voucher.'), reason: Reason.shape.reason })), async (c) => {
    const { voucher, reason } = c.req.valid('json');
    const staff = c.get('staff');
    const [kind, raw] = voucher.split('-') as [string, string];
    const id = Number(raw);
    const result = await sql.begin(async (tx) => {
      if (kind === 'OP') {
        const orderId = await cancelOrderPayment(tx, id, staff.name, reason);
        await audit(tx, staff, `Payment ${voucher} cancelled: ${reason}`, `/orders/${orderId}`);
      } else if (kind === 'BP') {
        const invoiceId = await voidBillPayment(tx, id, staff.name, reason);
        await audit(tx, staff, `Payment ${voucher} voided: ${reason}`, `/billing/${invoiceId}`);
      } else {
        const [payment] = await tx`select supplier_id from supplier_payments where id = ${id}`;
        if (!payment) throw new HTTPException(404, { message: 'That payment has already been removed.' });
        await cancelSupplierPayment(tx, payment.supplier_id, id, staff.name, reason);
        await audit(tx, staff, `Payment ${voucher} cancelled: ${reason}`, `/ledger/suppliers/${payment.supplier_id}`);
      }
      return { voucher };
    });
    return c.json(result);
  });

  // Opening balances and journal adjustments. One opening balance per account at a time.
  routes.post('/adjustments', jsonBody(Adjustment), async (c) => {
    const input = c.req.valid('json');
    const staff = c.get('staff');
    const id = await sql.begin(async (tx) => {
      const [party] =
        input.party === 'customer'
          ? await tx`select id, name, merged_into, ledger_closed as closed from customers where id = ${input.partyId} for update`
          : await tx`select id, name, null as merged_into, false as closed, opening_balance::float8 as opening from suppliers where id = ${input.partyId} for update`;
      if (!party) throw new HTTPException(404, { message: input.party === 'customer' ? 'That customer does not exist.' : 'That supplier does not exist.' });
      if (party.merged_into) throw new HTTPException(409, { message: 'This customer was merged into another record. Use that one.' });
      if (party.closed) throw new HTTPException(409, { message: `${party.name}’s account is closed. Reopen it first.` });
      await takeKey(tx, input.key, staff.name);
      if (input.kind === 'opening') {
        if (input.party === 'supplier' && party.opening !== 0)
          throw new HTTPException(409, { message: `${party.name} already has an opening balance of ${rupees(party.opening)} on their supplier record. Change it there.` });
        const column = input.party === 'customer' ? tx`customer_id` : tx`supplier_id`;
        const [existing] = await tx`select id from ledger_adjustments where ${column} = ${input.partyId} and kind = 'opening' and cancelled_at is null`;
        if (existing) throw new HTTPException(409, { message: `${party.name} already has an opening balance (OB-${existing.id}). Cancel it first to enter a new one.` });
      }
      const [row] = await tx`
        insert into ledger_adjustments ${tx({
          party: input.party,
          customer_id: input.party === 'customer' ? input.partyId : null,
          supplier_id: input.party === 'supplier' ? input.partyId : null,
          entry_date: input.date,
          kind: input.kind,
          debit: input.side === 'debit' ? input.amount : 0,
          credit: input.side === 'credit' ? input.amount : 0,
          note: input.note,
          created_by: staff.name,
        })} returning id`;
      const voucher = `${input.kind === 'opening' ? 'OB' : 'JV'}-${row!.id}`;
      await audit(tx, staff, `${input.kind === 'opening' ? 'Opening balance' : 'Adjustment'} ${voucher}: ${input.side} ${rupees(input.amount)} for ${party.name} · ${input.note}`, `/ledger/${input.party}s/${input.partyId}`, input);
      return row!.id as number;
    });
    return c.json({ id: String(id) }, 201);
  });

  routes.post('/adjustments/:id/cancel', jsonBody(Reason), async (c) => {
    const id = parse(Id, c.req.param('id'));
    const { reason } = c.req.valid('json');
    const staff = c.get('staff');
    await sql.begin(async (tx) => {
      const [row] = await tx`select id, kind, party, customer_id, supplier_id, debit::float8 as debit, credit::float8 as credit, cancelled_at from ledger_adjustments where id = ${id} for update`;
      if (!row) throw new HTTPException(404, { message: 'That adjustment does not exist.' });
      if (row.cancelled_at) throw new HTTPException(409, { message: 'That adjustment is already cancelled.' });
      await tx`update ledger_adjustments set cancelled_by = ${staff.name}, cancelled_at = now(), cancel_reason = ${reason} where id = ${id}`;
      const voucher = `${row.kind === 'opening' ? 'OB' : 'JV'}-${id}`;
      await audit(tx, staff, `${voucher} cancelled (${rupees(row.debit || row.credit)}): ${reason}`, `/ledger/${row.party}s/${row.customer_id ?? row.supplier_id}`);
    });
    return c.json({ id: String(id) });
  });

  // Active adjustments of an account, to cancel one.
  routes.get('/adjustments', async (c) => {
    const party = parse(z.enum(['customer', 'supplier']), c.req.query('party') ?? 'customer');
    const partyId = c.req.query('id') ? parse(Id, c.req.query('id')) : null;
    return c.json(
      await sql`
        select a.id::text as id, a.party, coalesce(a.customer_id, a.supplier_id) as "partyId", coalesce(cu.name, s.name) as name,
          to_char(a.entry_date, 'YYYY-MM-DD') as date, a.kind, a.debit::float8 as debit, a.credit::float8 as credit, a.note,
          a.created_by as "createdBy", a.created_at as "createdAt", a.cancelled_by as "cancelledBy", a.cancelled_at as "cancelledAt", nullif(a.cancel_reason, '') as "cancelReason"
        from ledger_adjustments a left join customers cu on cu.id = a.customer_id left join suppliers s on s.id = a.supplier_id
        where a.party = ${party} ${partyId === null ? sql`` : party === 'customer' ? sql`and a.customer_id = ${partyId}` : sql`and a.supplier_id = ${partyId}`}
        order by a.entry_date desc, a.id desc limit 500`,
    );
  });

  // Close a customer's account (it leaves the lists, its history stays), or reopen it. Only a settled account closes.
  routes.put('/customers/:id/closed', jsonBody(z.object({ closed: z.boolean() })), async (c) => {
    const id = parse(Id, c.req.param('id'));
    const { closed } = c.req.valid('json');
    const staff = c.get('staff');
    await sql.begin(async (tx) => {
      const [customer] = await tx`select name, merged_into from customers where id = ${id} for update`;
      if (!customer) throw new HTTPException(404, { message: 'That customer does not exist.' });
      if (closed) {
        const [account] = await accounts(tx, 'customer', indiaDay(), id);
        if (account && account.balance !== 0) throw new HTTPException(409, { message: `${customer.name}’s balance is ${rupees(Math.abs(account.balance))} ${account.balance > 0 ? 'Dr' : 'Cr'}. Settle it before closing the account.` });
      }
      await tx`update customers set ledger_closed = ${closed} where id = ${id}`;
      await audit(tx, staff, `${customer.name}’s account ${closed ? 'closed' : 'reopened'}`, `/ledger/customers/${id}`);
    });
    return c.json({ closed });
  });

  // Day book: every entry in a period, customers and suppliers, with day-wise and month-wise totals.
  routes.get('/reports/journal', async (c) => {
    const { from, to } = range(c.req.query());
    const [customers, suppliers] = await Promise.all([
      sql<(RawLine & { name: string })[]>`
        select l.*, cu.name from (${customerLines(sql)}) l join customers cu on cu.id = l.party_id where l.day between ${from} and ${to}`,
      sql<(RawLine & { name: string })[]>`
        select l.*, s.name from (${supplierLines(sql)}) l join suppliers s on s.id = l.party_id where l.day between ${from} and ${to}`,
    ]);
    const entries = [
      ...customers.map((row) => ({ row, party: 'customer' as const })),
      ...suppliers.map((row) => ({ row, party: 'supplier' as const })),
    ]
      .sort((a, b) => byPosting(a.row, b.row))
      .map(({ row, party }) => ({
        ref: `${party}:${row.ref}`,
        party,
        partyId: row.party_id,
        name: row.name,
        date: row.day,
        voucher: row.voucher,
        type: row.type,
        particulars: particulars(party, row),
        debit: r2(row.debit),
        credit: r2(row.credit),
        ...(row.method ? { method: row.method } : null),
        ...(row.link ? { link: row.link } : null),
      }));
    return c.json({ from, to, entries });
  });

  // Payments received and made in a period, each way of paying, by day and by month.
  routes.get('/reports/payments', async (c) => {
    const { from, to } = range(c.req.query());
    const rows = await sql`
      select 'received' as way, l.party_id, cu.name, l.day, l.voucher, l.type, l.against, l.method, l.note, l.by, (l.credit - l.debit)::float8 as amount
      from (${customerLines(sql)}) l join customers cu on cu.id = l.party_id
      where l.day between ${from} and ${to} and l.type in ('payment', 'payment_cancelled')
      union all
      select 'paid', l.party_id, s.name, l.day, l.voucher, l.type, l.against, l.method, l.note, l.by, (l.debit - l.credit)::float8
      from (${supplierLines(sql)}) l join suppliers s on s.id = l.party_id
      where l.day between ${from} and ${to} and l.type in ('payment', 'payment_cancelled')
      order by 4, 5`;
    const entries = rows.map((row) => ({
      way: row.way as 'received' | 'paid',
      partyId: row.party_id as number,
      name: row.name as string,
      date: row.day as string,
      voucher: row.voucher as string,
      cancelled: row.type === 'payment_cancelled',
      against: (row.against as string | null) ?? '',
      method: (row.method as string | null) ?? '',
      note: (row.note as string | null) ?? '',
      by: (row.by as string | null) ?? '',
      amount: r2(row.amount as number),
    }));
    const group = (key: (entry: (typeof entries)[number]) => string) => {
      const map = new Map<string, { key: string; received: number; paid: number }>();
      for (const entry of entries) {
        const id = key(entry);
        const total = map.get(id) ?? { key: id, received: 0, paid: 0 };
        total[entry.way] = r2(total[entry.way] + entry.amount);
        map.set(id, total);
      }
      return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
    };
    return c.json({
      from,
      to,
      entries,
      byDay: group((entry) => entry.date),
      byMonth: group((entry) => entry.date.slice(0, 7)),
      byMethod: group((entry) => entry.method || 'other'),
      totals: { received: sum(entries.filter((entry) => entry.way === 'received').map((entry) => entry.amount)), paid: sum(entries.filter((entry) => entry.way === 'paid').map((entry) => entry.amount)) },
    });
  });

  // What was done in the Ledger and to payments: who, when, what.
  routes.get('/audit', async (c) =>
    c.json(
      await sql`
        select id::text as id, at, by, summary, to_path as "to" from activity_log where area = 'ledger'
        union all
        select 'pc' || pc.id, pc.cancelled_at, pc.cancelled_by,
          case pc.kind when 'order' then 'OP-' else 'SP-' end || pc.payment_id || ' (' || pc.amount::text || ', ' || pc.method || coalesce(', ' || nullif(pc.against, ''), '') || ') removed' || coalesce(': ' || nullif(pc.reason, ''), ''),
          null
        from payment_cancellations pc
        where not exists (select 1 from activity_log l where l.area = 'ledger' and l.summary like (case pc.kind when 'order' then 'Payment OP-' else 'Payment SP-' end || pc.payment_id || ' cancelled%'))
        order by 2 desc limit 1000`,
    ),
  );

  routes.get('/settings', async (c) => c.json(await settings(sql)));
  routes.put('/settings', jsonBody(Settings), async (c) => {
    const input = c.req.valid('json');
    const staff = c.get('staff');
    await sql.begin(async (tx) => {
      for (const [key, value] of Object.entries(input)) await tx`insert into settings (key, value) values (${key}, ${value}) on conflict (key) do update set value = excluded.value`;
      await audit(tx, staff, 'Ledger settings changed', '/ledger/settings', input);
    });
    return c.json(await settings(sql));
  });

  return routes;
}

async function setting(sql: Sql | TransactionSql, key: keyof typeof SETTINGS) {
  const [row] = await sql`select value from settings where key = ${key}`;
  return (row?.value as string | undefined) ?? SETTINGS[key];
}
async function settings(sql: Sql | TransactionSql) {
  const rows = await sql`select key, value from settings where key in ${sql(Object.keys(SETTINGS))}`;
  return { ...SETTINGS, ...Object.fromEntries(rows.map((row) => [row.key, row.value])) } as { ledgerStatementNote: string; ledgerDefaultPeriod: 'fy' | 'month' | 'quarter' | 'all' };
}

/**
 * The same amount from (or to) the same account on the same day, recorded in the last ten minutes, is most likely the
 * same payment entered twice; it is refused until staff confirm it is a second one.
 */
async function refuseDuplicate(tx: TransactionSql, party: Party, id: number, amount: number, paidOn: string) {
  // One form's payments are saved in one transaction, so they share its time: each group is one receipt.
  const recent =
    party === 'customer'
      ? await tx`
          select sum(amount)::float8 as amount, max(by) as by from (
            select p.amount, p.by, p.created_at from order_payments p join orders o on o.id = p.order_id join app_devices d on d.id = o.device_id
            where coalesce((select merged_into from customers where id = d.customer_id), d.customer_id) = ${id} and p.paid_on = ${paidOn} and p.created_at > now() - interval '10 minutes'
              and p.method not in ('return', 'store_credit')
            union all
            select p.amount, p.by, p.created_at from invoice_payments p join sales_invoices i on i.id = p.invoice_id
            where coalesce((select merged_into from customers where id = i.customer_id), i.customer_id) = ${id} and p.paid_on = ${paidOn} and p.voided_at is null
              and p.created_at > now() - interval '10 minutes'
          ) recent group by created_at`
      : await tx`select sum(amount)::float8 as amount, max(by) as by from supplier_payments where supplier_id = ${id} and paid_on = ${paidOn} and created_at > now() - interval '10 minutes' group by created_at`;
  const same = recent.find((row) => r2(row.amount as number) === r2(amount));
  if (same) throw new HTTPException(409, { message: `${same.by} recorded ${rupees(amount)} for this account on the same day a few minutes ago. Is this a second payment?`, cause: { field: 'duplicate' } });
}
