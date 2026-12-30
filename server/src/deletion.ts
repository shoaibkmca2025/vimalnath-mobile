import type { Sql, TransactionSql } from 'postgres';

import { customerBalance } from './gst.ts';

/** What a deleted account, and everything cleared of its details, is called from then on. */
export const DELETED = 'Deleted account';

/** Returns and estimates carry their own copy of the customer; staff alerts and the activity history mention or copy it. */
async function clearRecords(tx: TransactionSql, name: string, path: string, of: { order: number } | { customers: number[] }) {
  const theirs = 'order' in of ? tx`order_id = ${of.order}` : tx`customer_id in ${tx(of.customers)}`;
  const returns = await tx`update sales_returns set ${tx({ customer_name: DELETED, customer_phone: '' })} where ${theirs} returning id`;
  const quotes = await tx`
    update quotations set ${tx({ customer_name: DELETED, customer_phone: '', customer_gstin: '', billing_address: '' })}, details = '{}' where ${theirs} returning id`;
  const paths = [path, ...returns.map((row) => `/returns/${row.id}`), ...quotes.map((row) => `/billing/quotations/${row.id}`)];
  await tx`update activity_log set summary = replace(summary, ${name}, ${DELETED}), before = null, after = null where to_path in ${tx(paths)}`;
  if (returns.length) await tx`delete from notifications where staff_id is not null and entity_type = 'return' and entity_id in ${tx(returns.map((row) => String(row.id)))}`;
}

/**
 * Clears a deleted account's name and contact details from the shop's records: each order once it's finished and paid
 * (until then the shop needs them to deliver it or collect the money), then the customer record once nothing is open or
 * owed and no other account uses it. Tax invoices and credit notes keep the buyer they were issued to.
 */
export async function clearDeletedAccount(tx: TransactionSql, id: number) {
  await tx`delete from notifications where staff_id is not null and entity_type = 'app_user' and entity_id = ${String(id)}`;

  const orders = await tx`
    select o.id, o.number, o.customer from orders o
    where o.device_id = ${id} and o.customer <> ${DELETED}
      and (o.status in ('cancelled', 'declined')
        or (o.status = 'delivered' and coalesce(o.bill_amount, o.total) <= coalesce((select sum(p.amount) from order_payments p where p.order_id = o.id), 0)))
      and not exists (select 1 from sales_returns r where r.order_id = o.id and r.status not in ('rejected', 'refunded', 'replaced', 'closed', 'cancelled'))
      and not exists (select 1 from sales_invoices i where i.order_id = o.id and i.status = 'draft')
    order by o.id for update of o`;
  for (const order of orders) {
    await clearRecords(tx, order.customer, `/orders/${order.id}`, { order: order.id });
    // Changes to several orders at once are logged with a copy of each, under no single order's page.
    const copy = `%"${order.number}"%`;
    await tx`update activity_log set before = null, after = null where area = 'orders' and (before::text like ${copy} or after::text like ${copy})`;
    await tx`delete from notifications where staff_id is not null and entity_type = 'order' and entity_id = ${String(order.id)}`;
    await tx`delete from notification_log where order_id = ${order.id}`;
    await tx`
      update orders set ${tx({
        customer: DELETED, phone: '', notes: '', internal_note: null, internal_note_by: null, internal_note_at: null,
        delivery: null, delivery_receiver_name: '', delivery_contact: '', delivery_alternate_contact: '', delivery_site_name: '', delivery_instructions: '',
      })}
      where id = ${order.id}`;
  }

  const [customer] = await tx`
    select c.id, c.name from customers c join app_devices d on d.customer_id = c.id
    where d.id = ${id} and c.name <> ${DELETED}
      and not exists (select 1 from app_devices other where other.customer_id = c.id and not (other.label = ${DELETED} and other.login is null))
      and not exists (select 1 from orders o join app_devices a on a.id = o.device_id where a.customer_id = c.id and o.customer <> ${DELETED})
    for update of c`;
  if (!customer) return;
  // With the records merged into it, which counter bills and returns may still point to.
  const ids = (await tx`select id from customers where id = ${customer.id} or merged_into = ${customer.id}`).map((row) => row.id as number);
  const [open] = await tx`
    select 1 from sales_returns where customer_id in ${tx(ids)} and status not in ('rejected', 'refunded', 'replaced', 'closed', 'cancelled')
    union all select 1 from sales_invoices where customer_id in ${tx(ids)} and status = 'draft' limit 1`;
  if (open || (await customerBalance(tx, customer.id)) > 0) return;
  await clearRecords(tx, customer.name, `/customers/${customer.id}`, { customers: ids });
  await tx`update activity_log set summary = replace(summary, ${customer.name}, ${DELETED}), before = null, after = null where to_path = ${`/ledger/customers/${customer.id}`}`;
  await tx`
    update customers set ${tx({ name: DELETED, phone: '', note: '', gstin: '', legal_name: '', billing_address: '', state: '', pincode: '' })}, tags = '{}'
    where id in ${tx(ids)}`;
}

/** Daily: finishes clearing deleted accounts whose orders or payments were still open when they were deleted. */
export async function clearDeletedAccounts(sql: Sql) {
  const accounts = await sql`
    select d.id from app_devices d
    where d.label = ${DELETED} and d.login is null
      and (exists (select 1 from orders o where o.device_id = d.id and o.customer <> ${DELETED})
        or exists (select 1 from customers c where c.id = d.customer_id and c.name <> ${DELETED}))
    order by d.id`;
  for (const account of accounts) await sql.begin((tx) => clearDeletedAccount(tx, account.id));
}
