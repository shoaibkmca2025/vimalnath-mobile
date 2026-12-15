-- Billing formats and order estimates (docs/ERP-ROADMAP.md, 5g). How a bill prints becomes a named format the shop can
-- keep several of (its own Tally layout, a retail bill, a delivery challan…), chosen per bill, per customer, or by
-- default. An order can have an estimate (a priced offer in its own EST series) that becomes the order's tax invoice when
-- it is delivered; the estimate itself is kept as it was. The customer can confirm they received a delivered order.

-- A format: what a document prints as (`document`), its design and paper, its look, and which parts it shows. Nothing in
-- it changes an amount: every figure comes from the bill.
create table invoice_templates (
  id integer generated always as identity primary key,
  name text not null check (length(name) between 1 and 60),
  -- invoice: tax invoices and bills; estimate: estimates and quotations; challan: delivery challans (no prices or tax).
  document text not null default 'invoice' check (document in ('invoice', 'estimate', 'challan')),
  layout text not null default 'classic' check (layout in ('classic', 'modern', 'compact')),
  paper_size text not null default 'A4' check (paper_size in ('A4', 'A5', 'thermal')),
  -- Printed at the top; empty: TAX INVOICE (BILL OF SUPPLY for a composition dealer), ESTIMATE or DELIVERY CHALLAN.
  heading text not null default '' check (length(heading) <= 40),
  theme_color text not null default '#2458e8' check (theme_color ~ '^#[0-9a-fA-F]{6}$'),
  logo text,
  signature text,
  footer text not null default '' check (length(footer) <= 300),
  -- Empty: the declaration and terms from GST and Invoice Settings.
  declaration text not null default '' check (length(declaration) <= 500),
  terms text not null default '' check (length(terms) <= 1000),
  -- Which parts print (see server/src/formats.ts, FormatOptions); a key left out takes its default.
  options jsonb not null default '{}',
  is_default boolean not null default false,
  -- The formats the shop starts with can be changed but not deleted.
  built_in boolean not null default false,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_by text,
  updated_at timestamptz
);
create unique index invoice_templates_name on invoice_templates (lower(name));
-- One default for each kind of document.
create unique index invoice_templates_default on invoice_templates (document) where is_default;

-- The formats the shop starts with, in the look Invoice Settings had, so bills print as before.
insert into invoice_templates (name, document, layout, paper_size, heading, theme_color, logo, signature, footer, options, built_in, created_by)
select t.name, t.document, t.layout, t.paper, case when t.document = 'invoice' then s.invoice_heading else '' end, s.theme_color, s.invoice_logo, s.signature,
  s.invoice_footer, t.options::jsonb, true, 'System'
from gst_settings s, (values
  (1, 'Vimalnath Original Invoice', 'invoice', 'classic', 'A4', '{}'),
  (2, 'Standard Tax Invoice', 'invoice', 'modern', 'A4', '{"references": "filled"}'),
  (3, 'Retail Invoice', 'invoice', 'compact', 'A5', '{"references": "none", "consignee": false, "balance": false}'),
  (4, 'Wholesale Invoice', 'invoice', 'classic', 'A4', '{"discountAmountColumn": true}'),
  (5, 'Estimate / Proforma Invoice', 'estimate', 'classic', 'A4', '{"balance": false}'),
  (6, 'Delivery Challan', 'challan', 'classic', 'A4', '{"prices": false, "balance": false, "hsnSummary": false, "bankDetails": false, "amountInWords": false}')
) as t(sort, name, document, layout, paper, options)
order by t.sort;

-- The default invoice format is the design Invoice Settings had chosen, on its paper.
update invoice_templates t set is_default = true, paper_size = s.paper_size
from gst_settings s
where t.name = case s.invoice_template when 'modern' then 'Standard Tax Invoice' when 'compact' then 'Retail Invoice' else 'Vimalnath Original Invoice' end;
update invoice_templates set is_default = true where name in ('Estimate / Proforma Invoice', 'Delivery Challan');

-- A bill or estimate printed in a chosen format (none: the customer's, else the default); a customer's own format.
alter table sales_invoices add column template_id integer references invoice_templates;
alter table customers add column invoice_template_id integer references invoice_templates;

-- Estimates are quotations for an order: their own series (EST-26-27-1), the order they price, its delivery and order
-- references, and their format. Only one estimate per order is open at a time; a cancelled or expired one frees it.
alter table quotations
  add column kind text not null default 'quotation' check (kind in ('quotation', 'estimate')),
  add column order_id integer references orders,
  add column details jsonb not null default '{}',
  add column template_id integer references invoice_templates,
  add constraint quotations_estimate_order check ((kind = 'estimate') = (order_id is not null));
create unique index quotations_one_estimate_per_order on quotations (order_id) where kind = 'estimate' and status not in ('cancelled', 'expired');

-- Bills record a change of format, and an estimate turned into the order's invoice.
alter table invoice_events drop constraint invoice_events_kind_check;
alter table invoice_events add constraint invoice_events_kind_check
  check (kind in ('created', 'edited', 'finalized', 'reopened', 'payment', 'payment_voided', 'cancelled', 'duplicated', 'converted', 'credit_note', 'format'));

-- The customer's word that a delivered order arrived (from the app).
alter table orders add column received_confirmed_at timestamptz;

-- The customer hears of an estimate sent for their order; the office hears when a customer confirms receipt.
insert into notification_templates (event, channel, audience, category, title, body, sort_order) values
  ('estimate_sent', 'push', 'customer', 'billing', 'Estimate for order {order}', 'Vimalnath sent estimate {number} for your order {order}: {total}. Open the order to see it.', 49),
  ('order_received_confirmed', 'inbox', 'staff', 'orders', '{customer} received {number}', '{customer} confirmed in the app that order {number} arrived.', 50)
on conflict (event) do nothing;
