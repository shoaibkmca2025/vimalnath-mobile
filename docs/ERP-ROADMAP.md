# Vimalnath Admin: shop management roadmap

The plan for turning the admin into a complete management system for an architectural hardware shop: products, stock, purchases, sales, GST billing, customers, suppliers, orders, payments, expenses and reports. It builds on what exists; nothing that works is replaced.

Status: ✅ done · 🔨 being built · ⬜ planned

## 1. What exists today

| Part | Stack | Where |
| --- | --- | --- |
| Customer app | Expo (React Native) for Android, iOS and web | `src/` |
| Admin | React 19 + Vite + React Router, own component set (no UI library), light and dark themes | `admin/` |
| API | Hono on Node, Postgres via `postgres`, Zod validation, cookie sessions for staff, tokens for phones | `server/` |
| Database | Postgres (Neon online, Docker locally), plain SQL migrations run in order | `server/migrations/` |
| Hosting | API as a Neon Function; admin and the app's web version as Cloudflare Workers | `deploy/` |

Working modules:

- **Sign-in and staff**: Owner, Sales, Catalogue editor and Inventory manager roles; password links; sign-in lockouts; activity log of every change.
- **Catalogue**: 650 products, options (variants) with MRP, specs, photos, categories (add, edit, reorder), price lists (add PDFs), price history.
- **Orders**: orders from the app, order requests sent from the admin, confirm → pack → dispatch → deliver, inventory panel, notes, print.
- **Customers**: profile from their app, tags, notes, merge duplicates, orders, what they buy.
- **Payments**: bill per order (cash or credit, editable amount), payments by cash, UPI, bank or cheque, split across a customer's oldest bills, overdue alerts after the credit period.
- **Stock**: stock per product option, prices (purchase, selling, wholesale), GST rate, HSN, unit, min and max, rack and warehouse, stock ledger with every change, add/take away/count, CSV import and export, delivered orders take stock out automatically, add, edit and delete products from the Stock page.
- **Dashboard**: today's sales, pending customer payments, stock value, low stock, sales by month, order figures, needs-attention list.
- **App content**: banners, videos, More Apps, notifications to phones, settings.

## 2. Architecture

The existing stack stays. New modules follow the patterns already in place:

- **One API, one database.** Each module is a set of tables (a migration), a Hono route file in `server/src/`, and admin pages in `admin/src/pages/`.
- **Ledgers, not overwritten balances.** Stock changes go through `stock_moves`; money goes through payment rows. A balance is the sum of its ledger, or is updated in the same transaction as the ledger row.
- **The server calculates.** Totals, tax and balances are worked out on the server from the lines; the admin's figures are previews.
- **Exactly once.** Anything that moves stock or money is a status change inside one locked transaction (draft → received, dispatched → delivered), and its reversal undoes exactly what it did.
- **Nothing financial is erased.** Drafts can be deleted; posted records are cancelled or reversed, with who and when.
- **Money**: whole rupees where the shop prices in rupees (MRP, order bills); rupees and paise (`numeric(14,2)`) for purchase rates, tax and supplier bills.
- **Roles** are checked on the server for every route; the admin hides what a role can't use.

## 3. Navigation

| Group | Page | Status |
| --- | --- | --- |
| Overview | Dashboard | ✅ (purchase cards 🔨) |
| Sales | Orders, Order Requests, Inventory (packing) | ✅ |
| Sales | Customers, Payments | ✅ |
| GST | GST Dashboard (with GSTR-3B working), Sales Register, tax invoices, Purchase Register (input tax credit), HSN Summary, GST Payments, GST Settings | ✅ |
| GST | Credit notes for returns (Sales Register tab, GSTR-3B and HSN net of them) | ✅ |
| GST | GSTR-1 working (B2B, B2C Large and Small, CDNR, CDNUR, documents issued; CSV per section in the offline tool's columns) | ✅ |
| GST | GSTR-2B matching, debit notes | ⬜ Phase 3 |
| Billing | Billing (dashboard and every bill), New Bill, Quotations & Estimates, Discount Approvals (red count), Discount Management, Discount Report, Billing Formats, Invoice Settings (Owner) | ✅ |
| Returns & Replacements | Returns Dashboard, Customer Returns, Product Replacements, Refund Management, Return Requests, Supplier Returns, Return Reports, Return Settings | ✅ |
| Sales | Feedback from the app | ✅ |
| Purchases | Purchases, Suppliers | ✅ |
| Purchases | Expenses (Accountant enters, Owner approves; bill upload; GST and seller GSTIN; cancelled, never deleted once approved) | ✅ |
| Catalogue | Products, Stock, Prices, Categories, Price Lists | ✅ |
| Reports | Profit & Loss (Tally's trading and P&L layout), Sales (day, week, month, year, customer, product, category, salesperson), Purchases, Stock (valuation, low and out, damaged and returned, movement), Cash & Bank books with the daily collection, Outstanding (customers and suppliers); CSV export and print | ✅ |
| App Content | Banners, videos, More Apps, media | ✅ |
| System | Activity, Staff, Notifications, Settings | ✅ (permissions ⬜) |

## 4. Database

Existing tables: `staff_users`, `customers`, `app_devices`, `products`, `product_options`, `categories`, `price_lists`, `orders`, `order_lines`, `order_events`, `order_payments`, `stock_items`, `stock_moves`, `notification_*`, `activity_log`, `settings`, `media_files`, and others.

New tables, by phase:

| Phase | Tables |
| --- | --- |
| 2 (✅) | `suppliers`, `purchases`, `purchase_items`, `supplier_payments`; `stock_moves` gains purchase moves |
| 3 (part ✅) | `gst_settings`, `sales_invoices`, `sales_invoice_items`, `invoice_counters`, `gst_payments`, purchases' `itc_*` columns, customers' GST columns; next: `credit_notes`,, `invoice_items`, `quotations`, `quotation_items`, `credit_notes`, `returns`, `return_items`, `invoice_numbers` (per type, per financial year); `customers` gains GSTIN, addresses, state, credit limit, opening balance |
| Returns (✅) | `return_settings`, `sales_returns`, `sales_return_items`, `replacement_items`, `return_events` (status history and audit log), `refund_transactions`, `sales_credit_notes`, `supplier_returns`, `supplier_return_items`, `supplier_return_events`; `stock_items` gains `held`, `damaged`, `defective`; `stock_moves` gains `bucket`, `return_id`, `supplier_return_id`; `sales_invoices` gains `return_id`; `order_payments` gains `refund_id` and the methods `return` and `store_credit` (migration 025) |
| 4 (✅) | `expenses`, `book_openings` (migration 027); reports read the existing tables (`server/src/reports.ts`) |
| Billing formats (✅) | `invoice_templates`; `sales_invoices.template_id`, `customers.invoice_template_id`; `quotations` gain `kind` (estimate), `order_id`, `details`, `template_id`; `orders.received_confirmed_at` (migration 046) |
| Billing (✅) | `measurement_units`, `invoice_payments`, `invoice_events` (audit with before and after), `quotations`, `quotation_items`; `sales_invoices.order_id` optional (counter bills) with customer, due date, GST-inclusive rates, bill discount, version; lines gain SKU, ₹ discount, charge lines; `stock_moves.invoice_id`; Invoice Settings columns on `gst_settings` (migration 029) |
| Discounts (✅) | `discount_rules` (default, category, product), `discount_approvals`, `discount_events`; staff discount level and limit; each bill and quotation line keeps the rule it was billed under (migration 030). Returns from counter bills: `sales_returns.order_id` optional (migration 031) |
| 5 | `permissions` (per role), `notifications` for staff, barcode labels |

Key relations: a purchase belongs to a supplier and has items pointing at a stock item (product + option); a stock move points at the order or purchase that caused it; a supplier payment points at a supplier and, usually, one purchase.

## 5. Workflows

- **Purchase**: draft (editable, deletable) → **Receive goods** → stock goes up for each line, exactly once, and the item's purchase price becomes the bill's rate → payments recorded against the bill. A received bill can't be edited; cancelling it takes the stock back out and keeps the record.
- **Sale from the app**: placed → confirmed → packed → dispatched → **delivered**: stock goes down once. Moving it back from delivered puts the stock back. Delivered also posts the order's tax invoice (`invoiceDeliveredOrder` in gst.ts, 8 Dec 2026): the draft staff left, with their discounts, or one drafted from the order; when it can't be posted (shop GST details, a line without a rate, the buyer's state, a discount awaiting approval) the order is still delivered, the draft stays, and the Owner and Accountant get an `invoice_not_issued` notification (migration 044). Printing the order then gives the tax invoice, not the estimate.
- **Customer payment**: against one bill, or one payment split over the oldest bills. Overdue after the credit period (Settings). The customer sees the same in the app's **Payments** screen (menu, 9 Dec 2026; `GET /v1/app/payments`, `server/src/statement.ts`): outstanding, paid of billed, the overdue amount, each bill (their orders and counter bills, every app account of the same customer) with what's left and its state, and each payment received. It reloads on opening, every 30 s while open and on returning to the app, so a payment recorded in the admin appears by itself.
- **Supplier payment**: against one bill, or on account; outstanding = opening balance + received bills − payments.
- **Stock count**: enter the counted quantity; the difference is recorded as a count.
- **GST invoice** (Phase 3): draft → posted (numbered per financial year) → cancelled or credit note. CGST + SGST inside the state, IGST outside, from the customer's state.
  Printed in the shop's own Tally format (their invoice VSC-26-27-412): rate before GST less a discount per line, GST on the total at each rate (CGST and SGST at half the rate each), rounded to the rupee; numbers `VSC-26-27-413` carry on from the last Tally number set in GST Settings; ship-to and bill-to with contacts, the reference boxes, the buyer's previous and current balance, an HSN/SAC tax table, amounts in words ("INR … Only"), bank details, declaration and jurisdiction.

## 5b. Counter billing and discounts (built)

**Bills** (`server/src/billing.ts`, `/v1/admin/billing`; Owners and Sales make them, the Accountant reads them and voids payments). A counter bill is a tax invoice without an order, in the same VSC series as order invoices.

- **Lines**: products from stock (billed in their stock unit), items typed by hand (any unit, including the shop's own from Invoice Settings), and charges (transport, packing: taxed, never discounted or taken from stock). A rate can be changed on the bill without touching the product's price.
- **Figures** (`computeInvoice`, the same on the server and in the editor): qty × rate less the line's % and ₹ discounts; rates typed with GST are taken back to before it; the bill discount is shared over the goods by value; GST at each rate (CGST + SGST, or IGST for another state; none for a composition dealer); rounded to the rupee. Grand total = taxable + GST + round off; balance = total − payments.
- **Steps**: draft (saved with Ctrl+S, deletable while it has no number) → **finalize** (Ctrl+Enter: the next number, the goods out of stock, refused below zero unless allowed for the bill or in Invoice Settings) → reopened by an Owner to correct it (keeps its number; finalizing again moves only the stock that changed) → cancelled (Owner or Accountant, after any payments are voided; the goods go back). Every action carries the bill's `version` and is logged with before and after.
- **Money**: advances on a draft and part payments (cash, UPI, bank, cheque, card), never past the total; a payment entered by mistake is voided with a reason and stays on record. The cash book counts them.
- **Print**: Classic (the Tally layout), Modern, Compact, or a thermal 80 mm receipt; A4 or A5; logo, signature, heading, footer and colour from Invoice Settings; PDF from the print dialog; WhatsApp sends a summary with the balance and bank details.
- **Quotations**: QTN-26-27-1, their own series; draft → sent → accepted → **converted** to a draft bill dated today (checked again before finalizing), or expired / cancelled.
- **Credit note**: from a finalized counter bill, a return (as for an order) gives the goods back and issues the GST credit note; the bill shows it in its history and can't be reopened or cancelled while it stands.

**Discounts** (`server/src/discounts.ts`, `/v1/admin/discounts`). Each goods line's rule: its product's own (while product overrides are on), else its category's, else the default policy, only between the rule's dates. A rule sets the lowest and highest discount (% or ₹ off each unit), the suggested one, and what billing staff may give alone. The discount counted is the whole of it before GST, the line's share of the bill discount included.

- Outside the range: shown on the line as it's typed, refused on saving and again before finalizing.
- Above the giver's authority (billing staff: the rule's staff limit; a manager: their own limit, never past the rule's maximum; Owners and discount admins: the rule's maximum): saving asks for approval; the bill can't be finalized until an Owner or discount admin approves it (Discount Approvals); a refusal needs a reason. Changing the discount asks again.
- Each finalized line keeps the rule's values, its source, the discount and its approval, so later rule changes don't change old bills. The Discount Report groups finalized bills by category, product, staff member or day, with the approval history and rule changes.

Tests: `server/tests/billing.test.ts`, `server/tests/discounts.test.ts`, the counter-bill return in `server/tests/returns.test.ts`, and `admin/tests/billing.test.ts` (the editor's figures match the server's).

## 5c. Notification Center (built)

**Inbox** (`server/src/notify.ts`, migration 033). Every notification is a `notifications` row for one customer account or one staff member, written in the same transaction as the change behind it (`notifyCustomer`, `notifyStaff`) with an `event_key` unique per person, so a retried change never notifies twice. The unread count and the app's icon badge come from these rows, never from a count kept on a phone.

- **Events**: orders (placed, received, confirmed, packed, dispatched, delivered, cancelled, changed, requests and answers), payments (received, invoice paid, recorded for staff), GST invoices, returns and credit notes, stock crossing to low or out, purchases received, discount requests and decisions, new and changed customers, and announcements from the admin. Wording comes from the templates on the Notifications page.
- **Phones**: `app_sessions` lets one account stay logged in on several phones; each session's `device_tokens` (FCM, Expo, or browser push) go when that phone logs out or FCM reports the token gone. Delivery goes through FCM HTTP v1 when `FCM_SERVICE_ACCOUNT` is set, and each try is in `notification_log`. Android channels follow the customer's category, sound and vibration choices; payment, billing and return alerts are hidden on the lock screen.
- **App**: Notification Center (filters, search, read, read all, delete), Notification Settings (categories, sound, vibration; Android 13 permission), taps open the order or the inbox.
- **Admin**: the bell and Notification Center for every role; Notifications page with delivery setup, templates, the delivery log, devices, announcements and payment reminder settings.
- **Scheduled**: payment reminders (hourly; **off by default**, `notification_settings.payment_reminders`) and retention (daily) run from the minutely notifier through `scheduled_runs`.
- **Needs**: Firebase project. `google-services.json` in `android/app/` (the Gradle plugin is applied only when it exists) and the service account JSON as `FCM_SERVICE_ACCOUNT` on the server. Without them everything works except alerts on phones.

Tests: `server/tests/notification-center.test.ts`, `server/tests/notifications.test.ts`, `server/tests/app-users.test.ts`.

## 5d. Checkout and delivery addresses (built)

**Accounts** (migration 034). Signup asks for the shop: name (required), GSTIN (optional, checked, its state code fills the state), and the shop's address (line, area, landmark, city, state, PIN). The address becomes the account's default delivery address. Older accounts are asked for what's missing once, at checkout. The User screen edits the same details.

- **Address book** (`server/src/addresses.ts`, `customer_addresses`): shop, home, site or other, with receiver, contacts, site name and one default per account. App: My Saved Addresses (add, edit, set default, delete).
- **Checkout** (`app/checkout.tsx`): ordering as (from the profile), deliver to a saved address, a saved one changed for this order only, or another address or site (optionally saved), delivery instructions, items with MRP and the GST inside them (rates from the shop's products), and one Place Order (a second tap does nothing; the order is queued once and the server takes it once). Then the Order Placed screen.
- **The order keeps a copy** of where it goes (`orders.delivery` and `delivery_*` columns, `delivery_address_id`), so later changes to the address book never move it. The notes also carry the address for shop servers from before checkout. The server reads the delivery leniently: a bad field is dropped rather than refusing the order, because a refused event stops the phone's queue.
- **Admin**: the order shows a Delivery card (saved, this order only, or site; receiver, contacts, address, instructions, call) and the customer's shop, mobile, GSTIN and address; the orders list shows where each order goes.

Tests: `server/tests/checkout.test.ts`.

## 5e. Shower Enclosure in the Cutlist (layouts built, Door's formula in, the rest to come)

A fourth Cutlist system, `shower` (migration 036; called the 16 × 35 Shower Cubicle until migration 042 renamed it the Shower Enclosure, subtitle "Hinged glass doors", and migration 047 (31 Dec 2026) the 16 × 35 Shower Enclosure, each only where staff hadn't renamed it), with six layouts (migrations 037 and 038): Door; Double Door; Fix + Door; Fix + Door + Fix; L Type: Fix + Door + Back Fix; T Type: Fix + Door + Door + Fix + Back Fix (named in migration 041). A back fix runs from the front glass back to the wall: for the L type from the end of the door, for the T type from between the two doors (an upside-down T, making two compartments). The doors are hinged. The pictures are 3D renders by `scripts/render_shower_enclosure.py` (a small numpy ray tracer, no 3D software or online service), as the shop briefed them: slim brushed champagne-gold frames round every pane (not frameless), clear glass, a gold towel-bar handle on each door (doors shown shut, no hinges), fixed panels in a gold sill, in a white marble bathroom with light floor tiles and warm downlights, all from the same front three-quarter view; the L's back fix returns to the wall, the T's runs back from between the doors with a shower in each compartment. They are `assets/images/shower/shower_door_01.webp` … `shower_t_type_06.webp` (migration 043). Earlier sets (3D renders in 039 and 040, flat drawings in 041 and 042) are replaced; each new set of pictures gets new file names, because phones keep pictures cached by their path. **Door** has Vimalnath's formula (`SHOWER_DOOR` in `src/lib/glass-calculator.ts`, known by the layout's name): length 500–1000 mm, height 1800–3000 mm; cutting length = length − 41.525, cutting height = height − 28 (shown in red); glass 21 mm smaller each way. Material list: Vertical (the door frame: two cutting heights and two cutting lengths) from 96″, 118″ and 138″ bars, and ODR (two heights and one length as entered) from 96″ and 118″ bars up to a 96″ cutting height and from all three above it, by the bar optimizer, shown in metres too; 4 shutter connectors, 2 ODR connectors, 4 aluminium hinges; gasket (8mm) one per vertical bar; bubble + inner gasket as long as the ODR bars, in feet; towel bar with handle. **Fix + Door** (`SHOWER_FIX_DOOR`, the first layout sized from more than one size: `asksDoorLength`, the screen then asks for the full length and height and the door's length) takes the door's length (500–1000 mm) and the height (1800 mm up to 118″, 2997 mm: the shop said 3000, but a taller ODR height doesn't fit its 118″ bars): fix cutting size = full length − door length × height, glass 23 mm smaller each way; door cutting size = door length − 57.525 × height − 44, glass 21 mm smaller each way (`panels` in the result lists both; the app, PDF and admin show each). The shop's two cases (height up to 96″ and up to 118″) have the same list: Vertical (two heights and two lengths of the door, and of the fix) from 96″, 118″ and 138″ bars; ODR (two heights and the door's length) from 96″ and 118″ bars; 8 shutter connectors, 2 ODR connectors, 4 aluminium hinges, gasket and bubble + inner gasket as for Door, towel bar with handle. Not given by the shop, so taken as: the fix more than 23 mm (so its glass is) and no longer than a 138″ bar. **Fix + Door + Fix** (`SHOWER_FIX_DOOR_FIX`, Vimalnath's rule of 8 Dec 2026; `asksFixLength`): the full length (900–3700 mm) and height, the door's length, and one fix's length, the left or the right one (Fix 1); Fix 2 = full length − door − Fix 1; both fixes as tall as the enclosure, glass 22 mm smaller (Fix + Door's is 23); the door's cutting size = door length − 41.525 × height − 44 (as for Door, not Fix + Door's 57.525), glass 21 mm smaller. One material list up to 118″: Vertical (two heights and two lengths of the door and of each fix) from 118″ bars only, so each fix is at most 2997 mm; 12 shutter connectors (4 per frame); a door magnet set; bubble and inner gasket given as two lengths (each as long as the ODR bars); everything else as Fix + Door. The other layouts' rules are still to come; until then tapping one shows "Cutting sizes for … are coming soon" (with the shop's phone number when Settings has one). The card shows the shop's photo (migration 038, `assets/images/shower-cubicle-photo.webp`, portrait set on a blurred 4:3 copy); staff can change it in the admin (Cutlist Systems → Shower Enclosure → Edit System).

- Apps from before it open any system they don't know as the folding calculator, so `/v1/app/content` sends only the systems the app lists in `systems=`; apps that send nothing get the first three. Each kind of app gets its own content version.
- A shop server from before it sends three systems (or no shower layouts); the app then shows its own shower card and layouts.

Tests: `server/tests/sync.test.ts`, `server/tests/calculators.test.ts`.

## 5a. Returns & Replacements (built)

**Customer returns** (`server/src/returns.ts`, `/v1/admin/returns`). A return comes from a delivered order, or from a finalized counter bill, and copies each line as it was sold: from the posted tax invoice when there is one (rate before GST, HSN, the line's own CGST/SGST/IGST, a whole line giving back exactly its tax), otherwise at the price billed. Only what was sold less what other returns (not rejected or cancelled) already take can come back.

- Steps: Pending → Under Review → Approved / Rejected → Product Received → Quality Checked → Refund Processed / Replacement Completed → Closed; Cancelled before or after receipt (after receipt it is a reversal: its stock moves are undone and its credit note cancelled; not once money has been paid).
- Every step locks the return and carries its `version`: an action from an out-of-date screen is refused with who changed it, so two people can't act at once and a repeated approval moves nothing twice.
- **Stock**: received goods go into `held` stock (or straight back on sale for unopened goods, if Return Settings say so); the quality check moves each item to stock for sale, damaged, defective, or writes it off. Restocking goods that came back damaged, used or incomplete needs a reason. Replacements take their goods out of saleable stock, never below zero unless allowed. Every change is a `stock_moves` row with the bucket, the return and the balance after it.
- **Money**: `refund_transactions`, out (cash, UPI, bank, cheque, original method, store credit, or set against one of the customer's orders, which records an `order_payments` row of method `return`) or in (the difference for a dearer replacement). Partial and several refunds, never past what's owed; optional approval; pending → approved → processing → completed / failed / cancelled. Store credit is spent from Payments (method `store_credit`), checked against what the customer holds.
- **GST**: a credit note (`CN-26-27-1`, its own series per financial year) for the goods back against a posted invoice, issued on receipt or by hand; a replacement under "credit note + new tax invoice" drafts a tax invoice for the goods given (`sales_invoices.return_id`), posted from GST without touching the order's bill. Original invoices are never rewritten; an invoice with a credit note can't be cancelled. The Sales Register lists credit notes, and the GSTR-3B working, HSN summary and dashboard chart are net of them. Nothing is filed with GSTN.
- **Permissions** (Return Settings): which roles record, approve, receive, check and refund; Owners always may. A return later than the return period, or from a category not marked returnable, is flagged and waits for approval, never refused.
- **Receipt**: printed (and saved as PDF from the print dialog) in the shop's invoice layout, as the credit note when there is one; shared on WhatsApp as a text summary.

**Supplier returns** (`server/src/supplier-returns.ts`, Owners): against a received bill at its rates. Draft → Approved → Dispatched (goods leave the chosen stock: for sale, damaged or defective) → Supplier Received → Credit Note Received → Settled (against what the shop owes, or a refund) → Closed. The supplier's credit note lowers what the shop owes them and the input tax credit in the GSTR-3B working.

Tests: `server/tests/returns.test.ts` (the real-world cases: one item of several, a whole invoice, dearer, cheaper and equal replacements, partial refunds, damaged goods, a rejected return, a supplier return, credit notes, duplicate approval, two people at once, edits after approval, reversal) and `admin/tests/returns.test.ts`.

## 5f. Ledger (built 9 Dec 2026)

**Account statements** (`server/src/ledger.ts`, `/v1/admin/ledger`; the Owner and the Accountant; admin pages under `/ledger`). Every customer's and supplier's account is worked out from the records already kept — orders' bills and tax invoices, counter bills, payments, returns, supplier bills, credit notes — so nothing is entered twice and the ledger can't disagree with them. Migration 045 adds only what had nowhere to live: `ledger_adjustments` (opening balances and journal adjustments), `payment_cancellations` (a removed payment's copy), `ledger_requests` (one record per payment form) and `customers.ledger_closed`; and "Other" as a way to pay.

- **Customer** (Dr = owes more): Dr an order's bill from placing through delivery (on its tax invoice's date once posted) and each posted counter bill; Cr every payment received; Cr a return's value given as store credit or set against another order (spending that credit isn't posted again); a return refunded in money posts its credit and the payout; Dr/Cr opening balances and adjustments. Balance = what the bills say is owed (+ adjustments) − store credit held unspent − any payment beyond a bill.
- **Supplier** (Cr = the shop owes more): opening balance, received bills, payments, the supplier's credit notes, refunds from them, adjustments. Balance = Purchases' "outstanding" (which now counts Ledger adjustments).
- **Reversals, not deletions**: a counter bill cancelled after posting, a received purchase bill cancelled, an order or supplier payment removed (its copy kept with who, when and why), a counter-bill payment voided, an adjustment cancelled — each stays on its day and its reversal is posted on the day it was undone.
- **Statement**: Date, Voucher (OP-/BP-/SP- payments, OB-/JV- adjustments, bill and return numbers), Type, Particulars, Debit, Credit, running balance; balance brought forward for the period chosen (today … financial year, custom, from the beginning); open bills; ageing. Print / save as PDF on A4 with the shop's GST letterhead and page numbers; Share (a summary and the statement as CSV where the browser can); CSV.
- **Payments from the Ledger**: received from a customer across their open orders and counter bills (oldest due first, or as chosen; orders in whole rupees, counter bills in paise; never more than a bill owes), paid to a supplier against their bills with the rest on account. They go through the same functions as the order, billing and supplier screens (same checks, customer notifications, cash book). Saving the same form twice records it once; the same amount for the same account on the same day within 10 minutes asks first.
- **Ageing**: from each bill's due date (order: delivery + the credit period, or delivery for cash; counter bill: its due date; supplier bill: bill date + payment days) into not due, 0–30, 31–60, 61–90 and 90+ days. Credit not tied to a bill is taken off the oldest first; the buckets always add up to the balance.
- **Reports**: day book (every entry, both ledgers), payments received and made by day, month and way of paying (net of cancellations), outstanding with ageing, audit trail (every Ledger action is written to the activity log in the same transaction).
- **Settings**: the period statements open on, a note printed on statements, customers' opening balances (one active at a time), closing a settled customer account and reopening it, exports. Financial years run April–March; balances carry forward by themselves.
- **App**: a customer's opening balance and adjustments show on the app's Payments screen (an opening balance as something owed; a credit taken off the oldest bills).

Single shop: there is no branch or company field anywhere in the data, so the Ledger has none.

Tests: `server/tests/ledger.test.ts` (running balance and periods, allocation and its checks, duplicate forms, cancellation reversals for all three payment kinds, returns credited once, store credit, opening balances and adjustments, closing accounts, the supplier ledger matching Purchases, ageing, dashboard and reports, permissions).

## 5g. Order to tax invoice, billing formats and estimates (built 10 Dec 2026)

**Order → estimate → delivery → tax invoice.** An app order is placed, accepted and moved along as before. Before it goes, staff can make its **estimate** (`POST /v1/admin/billing/estimates`, `quotations.kind = 'estimate'`, own series `EST-26-27-1`, one open per order): priced from the order at MRP with HSN, unit and GST rate from Stock; staff set per-line % and ₹ discounts, a bill discount and charges such as delivery (the bill editor), send it (the customer sees it on the order in the app and gets an `estimate_sent` notification) and approve it. Marking the order **Delivered** posts its tax invoice (`invoiceDeliveredOrder`): from the **approved** estimate when there is one (`estimateLinesForOrder`: the estimate's rates, discounts and charges, the order's delivered quantities, items added since at MRP; taxes worked out again for the place of supply), else from the order. The estimate is kept as it was, marked converted, and linked both ways (`sales_invoices.quotation_id`, `quotations.invoice_id`, an invoice event "From estimate …"). One invoice per order (the existing unique index); an estimate never converts twice; a cancelled invoice frees the order, and invoicing it again starts from the same estimate; deleting that draft puts the estimate back to approved. Estimates are never headed as tax invoices.

- **Buyer on order invoices**: the customer record's GST details, else what the customer gave in the app (business name, GSTIN, shop address, state), so app orders get a place of supply and post on delivery; ship-to is the order's checkout delivery address.
- **Customer confirms receipt** of a delivered order in the app (`POST /v1/app/orders/:id/received`, `orders.received_confirmed_at`, once); the office is told (`order_received_confirmed`) and the order and invoice pages show it.

**Billing formats** (`server/src/formats.ts`, `invoice_templates`, migration 046; admin **Billing → Billing Formats**, Owners change them). A format is a name, what it prints (tax invoice, estimate or delivery challan), a design (Classic = the shop's Tally layout, Modern, Compact), paper (A4, A5, thermal), heading, colour, logo, signature, footer, its own declaration and terms, and which parts show: reference boxes (all as Tally, only those filled in, none), consignee, HSN summary, bank details, previous/current balance, declaration, amounts in words, signatory, Disc. % and discount-amount columns, jurisdiction; a challan never prints prices. Six to start (Vimalnath Original Invoice, the default, in the look Invoice Settings had; Standard Tax Invoice; Retail Invoice; Wholesale Invoice; Estimate / Proforma Invoice; Delivery Challan). Make, edit, duplicate (the original stays), rename, set the default per kind, delete one the shop added that no bill or customer uses; a live preview shows a sample bill in the format before saving. A heading that passes one kind of document off as another is refused. Every change is in the activity log.

- **Which format prints**: the one chosen for the bill or estimate (editor, or "Use for this bill" on its page, logged in the bill's history), else the customer's (Customer page → Billing format), else the default for its kind. Any bill also prints as its **delivery challan**. A format changes the look, never a figure, so a posted bill may change format.
- Invoice Settings keeps the shop's details, wording and billing rules; how bills look moved to Billing Formats.

**Customer's My Orders** (app): each order shows its bill (`billing` in `GET /v1/app/orders`): the tax invoice number and date once issued (or the estimate the shop sent before it), total, paid, balance, payment state (paid, partially paid, unpaid, overdue, not due yet), due day; **View** (kept in Saved PDFs under Invoices, one copy per invoice, opened in the app's PDF viewer; a new tab on the web), **Download PDF**, **Share** (WhatsApp, mail…), and **Confirm Receipt**. The list shows "Invoice VSC-26-27-413 · Partially paid". The page comes from the server (`GET /v1/app/documents/invoice|estimate/:id`, `server/src/documents.ts` and `invoice-html.ts`): the shop's Tally layout drawn from the invoice's stored figures in its format, A4, the table header repeated on every page, the logo embedded, so the customer's PDF is the very invoice the shop keeps. Only that customer's posted invoices and sent estimates open; anything else is "not found".

**Admin**: the billing list adds Order, Paid and Outstanding columns; order invoices get Print, PDF, WhatsApp, the format picker and the challan; the order page has an Estimate card; Quotations & Estimates lists both (estimates link to their order and invoice).

Tests: `server/tests/billing-formats.test.ts` (the shop's VSC-26-27-412 printed with the same figures, words, HSN summary and balances; formats made, renamed, copied, defaulted and deleted only when unused; the whole order → estimate with discount and delivery charge → sent → approved → delivered with a changed quantity → numbered invoice in the app → part and full payment → receipt → cancel and invoice again; formats per customer and per bill, challan without prices, estimate headings), `admin/tests/formats.test.ts`.

## 6. Roadmap

| Phase | Contents | Status |
| --- | --- | --- |
| 1. Core | Sign-in, dashboard, products and categories, stock and stock ledger, customers, customer payments | ✅ |
| 2. Purchases | Suppliers (profile, ledger, outstanding), purchase bills with items, freight, discount and GST, receive goods → stock in, supplier payments, bill attachment, dashboard purchase cards | ✅ |
| 3. Billing and GST | Done: GST settings, customer GST details, tax invoices from orders (CGST/SGST or IGST by place of supply, numbered per financial year, print, cancel), purchase tax split and input tax credit review, registers, HSN summary, GSTR-3B working with the legal set-off order, GST payments. Credit notes with returns are done (Phase 4 below). Also done: GSTR-1 working with CSV per section, customer credit limits (migration 028; warned on the customer and their open orders). Counter billing with quotations, payments, templates and category-wise discounts is built (5b above). Next: GSTR-2B upload and matching, debit notes | 🔨 |
| Returns & Replacements | Customer returns and exchanges with approval, receipt, quality check and restocking rules, refunds and store credit, GST credit notes, supplier returns, dashboard, reports, settings and permissions | ✅ |
| Ledger | Customer and supplier statements with running balance, payments with allocation, adjustments and opening balances, reversals, ageing, day book, payment reports, audit, print/PDF, CSV | ✅ |
| Order invoicing | Order estimates (EST) sent to the app and approved, delivery turning them into the tax invoice, billing formats (several, per bill or customer, delivery challan), the invoice in the app's My Orders (view, download, share, payment state), receipt confirmed in the app | ✅ |
| 4. Accounts and reports | Expenses, cash and bank book, sales, purchase, stock and GST reports, profit and loss, CSV (opens in Excel) and print (save as PDF); date filters for today, yesterday, this week, month, quarter and financial year | ✅ |
| 5. Advanced | Barcodes and QR labels, barcode billing, Accountant and Manager roles with permissions, staff notifications, stock ageing, customer-specific prices | ⬜ |

## 7. Decisions needed

1. **Official GST invoices.** Decided 21 Nov 2026: the admin issues the GST tax invoices. The registration type is a setting (Regular by default) for the accountant to confirm.
2. **When stock goes out.** Now: when an order is marked delivered. It can be made a setting (confirmed, dispatched or delivered).
3. **New roles.** Accountant and Manager arrive with permissions in Phase 5; until then purchases and suppliers are Owner-only.
