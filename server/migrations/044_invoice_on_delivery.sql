-- A delivered order's tax invoice is now posted on its own (orders.ts, invoiceDeliveredOrder in gst.ts, 8 Dec 2026).
-- When it can't be (the shop's GST details missing, a line without a rate, the buyer's state unknown, a discount waiting
-- for approval), the Owner and the Accountant hear why, to fix it and post it from the order.
insert into notification_templates (event, channel, audience, category, title, body, sort_order) values
  ('invoice_not_issued', 'inbox', 'staff', 'billing', 'Tax invoice not issued: {number}', '{number} was delivered, but its tax invoice couldn’t be posted: {reason} Open the order to fix it and post the invoice.', 48)
on conflict (event) do nothing;
