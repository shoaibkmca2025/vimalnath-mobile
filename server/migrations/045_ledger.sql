-- The Ledger (9 Dec 2026): account statements for customers and suppliers, built from the bills, payments, returns
-- and credit notes already on record (server/src/ledger.ts), so nothing is entered twice. What this adds:

-- Opening balances (what a customer owed, or the shop owed a supplier, before these books) and journal adjustments.
-- Never deleted: a wrong one is cancelled with a reason, which shows as its reversal.
create table ledger_adjustments (
  id integer generated always as identity primary key,
  party text not null check (party in ('customer', 'supplier')),
  customer_id integer references customers,
  supplier_id integer references suppliers,
  entry_date date not null,
  kind text not null check (kind in ('opening', 'journal')),
  -- In rupees and paise. A customer's debit is what they owe more; a supplier's credit is what the shop owes them more.
  debit numeric(14, 2) not null default 0 check (debit >= 0),
  credit numeric(14, 2) not null default 0 check (credit >= 0),
  note text not null default '',
  created_by text not null,
  created_at timestamptz not null default now(),
  cancelled_by text,
  cancelled_at timestamptz,
  cancel_reason text not null default '',
  check ((debit > 0) <> (credit > 0)),
  check ((party = 'customer') = (customer_id is not null) and (party = 'supplier') = (supplier_id is not null))
);
create index ledger_adjustments_customer on ledger_adjustments (customer_id) where customer_id is not null;
create index ledger_adjustments_supplier on ledger_adjustments (supplier_id) where supplier_id is not null;

-- A customer's order payment, or a supplier payment, removed as a mistake: a copy is kept, so the ledger shows the
-- payment and its reversal, and who removed it, when and why. (A counter bill's payment is voided in place instead.)
create table payment_cancellations (
  id integer generated always as identity primary key,
  kind text not null check (kind in ('order', 'supplier')),
  payment_id integer not null,
  customer_id integer references customers,
  supplier_id integer references suppliers,
  -- The order's or purchase bill's number it was against; empty for a supplier payment on account.
  against text not null default '',
  amount numeric(14, 2) not null,
  method text not null,
  paid_on date not null,
  note text not null default '',
  recorded_by text not null,
  recorded_at timestamptz not null,
  cancelled_by text not null,
  cancelled_at timestamptz not null default now(),
  reason text not null default '',
  unique (kind, payment_id)
);

-- Each payment form submitted from the Ledger carries a key, so pressing Save twice records it once.
create table ledger_requests (
  key text primary key,
  created_by text not null,
  created_at timestamptz not null default now()
);

-- A customer account closed in the Ledger: it leaves the account lists, keeps its history.
alter table customers add column ledger_closed boolean not null default false;

-- "Other" as a way to pay or be paid, beside cash, UPI, bank transfer and cheque (and card on counter bills).
alter table order_payments drop constraint order_payments_method_check;
alter table order_payments add constraint order_payments_method_check check (method in ('cash', 'upi', 'bank', 'cheque', 'other', 'return', 'store_credit'));
alter table invoice_payments drop constraint invoice_payments_method_check;
alter table invoice_payments add constraint invoice_payments_method_check check (method in ('cash', 'upi', 'bank', 'cheque', 'card', 'other'));
alter table supplier_payments drop constraint supplier_payments_method_check;
alter table supplier_payments add constraint supplier_payments_method_check check (method in ('cash', 'upi', 'bank', 'cheque', 'other'));
