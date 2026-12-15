import type { Sql } from 'postgres';

import { indiaDay, r2 } from './gst.ts';

/**
 * A customer's own account with the shop, for the app's Payments screen (GET /v1/app/payments): every bill they owe
 * for, what they have paid, and what is left, worked out as the admin works out a customer's balance.
 *
 * Bills are their orders from placing through delivery (the bill staff set, else the order's total), and the shop's
 * counter bills made out to them. "Them" is every app account of the same customer, once staff have linked the account
 * to a customer, or just this account until then. An order is due on delivery (cash) or the credit period after it
 * (credit); a counter bill on its due day. Payments are what staff recorded against those bills: money received, a
 * returned item's refund, store credit; a voided counter-bill payment doesn't count.
 */

export type PaymentState = 'paid' | 'overdue' | 'due' | 'open' | 'noBill';

export type StatementBill = {
  /** adjustment: an opening balance or adjustment the shop made in its Ledger. */
  kind: 'order' | 'bill' | 'adjustment';
  id: string;
  /** The order's number (VSC-0057), or the counter bill's invoice number. */
  number: string;
  /** The order's tax invoice, once posted. */
  invoice?: string;
  /** Placed, or the bill's date: YYYY-MM-DD. */
  date: string;
  amount: number;
  paid: number;
  remaining: number;
  /** The last day to pay without being late, once it has one (an order once delivered): YYYY-MM-DD. */
  due?: string;
  state: PaymentState;
  lateDays: number;
};

export type StatementPayment = { id: string; date: string; amount: number; method: string; against: string };

export type Statement = { billed: number; paid: number; outstanding: number; overdue: number; bills: StatementBill[]; payments: StatementPayment[] };

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export async function accountStatement(sql: Sql, deviceId: number, today = indiaDay()): Promise<Statement> {
  const [credit] = await sql`select value from settings where key = 'creditDays'`;
  const creditDays = /^\d{1,3}$/.test(credit?.value ?? '') ? Number(credit!.value) : 30;
  const scope = sql`
    me as (
      select d.id as account, coalesce((select merged_into from customers where id = d.customer_id), d.customer_id) as customer
      from app_devices d where d.id = ${deviceId}
    ),
    accounts as (
      select d.id from app_devices d, me
      where d.id = me.account or (me.customer is not null and coalesce((select merged_into from customers where id = d.customer_id), d.customer_id) = me.customer)
    )`;
  const [orders, bills, payments, adjustments] = await Promise.all([
    sql`
      with ${scope}
      select o.id::text as id, o.number, 'order' as kind,
        to_char((o.placed_at at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD') as date,
        coalesce(o.bill_amount, o.total)::float8 as amount,
        coalesce((select sum(p.amount) from order_payments p where p.order_id = o.id), 0)::float8 as paid,
        (select i.number from sales_invoices i where i.order_id = o.id and i.status = 'posted' and i.return_id is null limit 1) as invoice,
        case when o.status = 'delivered' then to_char(((select max(e.at) from order_events e where e.order_id = o.id and e.status = 'delivered') at time zone 'Asia/Kolkata')::date
          + case when o.payment_terms = 'cash' then 0 else ${creditDays}::int end, 'YYYY-MM-DD') end as due
      from orders o where o.device_id in (select id from accounts) and o.status in ('placed', 'confirmed', 'packed', 'dispatched', 'delivered')`,
    sql`
      with ${scope}
      select i.id::text as id, i.number, 'bill' as kind, to_char(i.invoice_date, 'YYYY-MM-DD') as date, i.total::float8 as amount,
        coalesce((select sum(p.amount) from invoice_payments p where p.invoice_id = i.id and p.voided_at is null), 0)::float8 as paid,
        null as invoice, to_char(i.due_date, 'YYYY-MM-DD') as due
      from sales_invoices i, me
      where i.order_id is null and i.return_id is null and i.status = 'posted' and me.customer is not null
        and coalesce((select merged_into from customers where id = i.customer_id), i.customer_id) = me.customer`,
    sql`
      with ${scope}
      select 'o' || p.id as id, to_char(p.paid_on, 'YYYY-MM-DD') as date, p.amount::float8 as amount, p.method, o.number as against, p.created_at
      from order_payments p join orders o on o.id = p.order_id
      where o.device_id in (select id from accounts) and o.status in ('placed', 'confirmed', 'packed', 'dispatched', 'delivered')
      union all
      select 'b' || p.id, to_char(p.paid_on, 'YYYY-MM-DD'), p.amount::float8, p.method, i.number, p.created_at
      from invoice_payments p join sales_invoices i on i.id = p.invoice_id, me
      where p.voided_at is null and i.order_id is null and i.return_id is null and i.status = 'posted' and me.customer is not null
        and coalesce((select merged_into from customers where id = i.customer_id), i.customer_id) = me.customer
      order by 2 desc, 6 desc`,
    sql`
      with ${scope}
      select a.id::text as id, a.kind, to_char(a.entry_date, 'YYYY-MM-DD') as date, a.debit::float8 as debit, a.credit::float8 as credit, a.created_at
      from ledger_adjustments a, me
      where a.party = 'customer' and a.cancelled_at is null and me.customer is not null
        and coalesce((select merged_into from customers where id = a.customer_id), a.customer_id) = me.customer
      order by a.entry_date, a.id`,
  ]);
  // An opening balance, or an amount the shop added, is owed like a bill (due on its day); an amount it took off is
  // credited to the oldest bills first, as the shop's Ledger ages it.
  type Row = { id: string; number: string; kind: StatementBill['kind']; date: string; amount: number; paid: number; invoice: string | null; due: string | null };
  const label = (kind: string) => (kind === 'opening' ? 'Opening balance' : 'Adjustment');
  const rows: Row[] = [
    ...[...orders, ...bills].map((row) => ({
      id: row.id as string,
      number: row.number as string,
      kind: row.kind as StatementBill['kind'],
      date: row.date as string,
      amount: r2(Number(row.amount)),
      paid: r2(Number(row.paid)),
      invoice: (row.invoice as string | null) ?? null,
      due: (row.due as string | null) ?? null,
    })),
    ...adjustments
      .filter((row) => Number(row.debit) > 0)
      .map((row) => ({ id: `a${row.id}`, number: label(row.kind as string), kind: 'adjustment' as const, date: row.date as string, amount: r2(Number(row.debit)), paid: 0, invoice: null, due: row.date as string })),
  ];
  const credits = adjustments.filter((row) => Number(row.credit) > 0);
  let pool = r2(credits.reduce((total, row) => total + Number(row.credit), 0));
  for (const row of [...rows].sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999') || a.date.localeCompare(b.date))) {
    if (pool <= 0) break;
    const take = Math.min(pool, Math.max(0, r2(row.amount - row.paid)));
    row.paid = r2(row.paid + take);
    pool = r2(pool - take);
  }
  const statementBills: StatementBill[] = rows.map((row) => {
    const { amount, paid } = row;
    const remaining = r2(Math.max(0, amount - paid));
    const due = row.due ?? undefined;
    const late = Boolean(due && today > due && remaining > 0);
    const state: PaymentState = amount === 0 && paid === 0 ? 'noBill' : remaining === 0 ? 'paid' : late ? 'overdue' : due ? 'due' : 'open';
    return {
      kind: row.kind,
      id: row.id,
      number: row.number,
      ...(row.invoice ? { invoice: row.invoice } : null),
      date: row.date,
      amount,
      paid,
      remaining,
      ...(due ? { due } : null),
      state,
      lateDays: late ? daysBetween(due!, today) : 0,
    };
  });
  // Most urgent first: overdue (longest late first), then due soonest, then not due yet, then paid; newest within each.
  const rank: Record<PaymentState, number> = { overdue: 0, due: 1, open: 2, noBill: 3, paid: 4 };
  statementBills.sort(
    (a, b) => rank[a.state] - rank[b.state] || b.lateDays - a.lateDays || (a.due ?? '').localeCompare(b.due ?? '') || b.date.localeCompare(a.date),
  );
  const sum = (values: number[]) => r2(values.reduce((total, value) => total + value, 0));
  return {
    billed: sum(statementBills.map((bill) => bill.amount)),
    paid: sum(statementBills.map((bill) => bill.paid)),
    outstanding: sum(statementBills.map((bill) => bill.remaining)),
    overdue: sum(statementBills.filter((bill) => bill.state === 'overdue').map((bill) => bill.remaining)),
    bills: statementBills,
    payments: [
      ...payments.map((row) => ({ id: row.id as string, date: row.date as string, amount: r2(Number(row.amount)), method: row.method as string, against: row.against as string })),
      ...credits.map((row) => ({ id: `a${row.id}`, date: row.date as string, amount: r2(Number(row.credit)), method: 'adjustment', against: label(row.kind as string) })),
    ].sort((a, b) => b.date.localeCompare(a.date)),
  };
}
