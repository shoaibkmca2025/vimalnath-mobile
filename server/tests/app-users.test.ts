import assert from 'node:assert/strict';
import { test } from 'node:test';

import type postgres from 'postgres';

import { createApp } from '../src/app.ts';
import { appRoutes, appUserAdminRoutes } from '../src/app-users.ts';
import { clearDeletedAccounts } from '../src/deletion.ts';
import { migrate } from '../src/migrate.ts';
import { adminRoutes, issuePasswordLink } from '../src/staff.ts';
import { needsDatabase as skip, testDatabase } from './test-db.ts';

const ORIGIN = 'https://admin.example.com';
const PASSWORD = 'correct horse battery';
let app: ReturnType<typeof createApp>;
let sql: postgres.Sql;
let next = 0;

type AppUser = { id: number; label: string; name: string; business: string; phone: string; email: string; blocked: boolean; lastSeenAt: string | null; profileUpdatedAt: string | null; orders: number; views: number };
type Orders = { customerId: string; orders: { id: string; mobileEventId: string; mobileOrderId: string; status: string }[] };

testDatabase('app_users', async (client) => {
  sql = client;
  await migrate(sql);
  app = createApp({ adminOrigin: ORIGIN, production: false, trustProxy: true, checkDatabase: async () => 1, requestsPerMinute: 100000 });
  const admin = adminRoutes(sql, { adminOrigin: ORIGIN, production: false, trustProxy: true });
  admin.route('/app-users', appUserAdminRoutes(sql));
  app.route('/v1/admin', admin);
  app.route('/v1/app', appRoutes(sql));
});

const send = (path: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
  app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1', ...headers } });

/** A signed-in staff member's cookie header. */
async function staff(role: string) {
  const email = `staff${++next}@example.com`;
  const [row] = await sql`insert into staff_users (name, email, role) values (${`Staff ${next}`}, ${email}, ${role}) returning id`;
  const token = new URL(await issuePasswordLink(sql, row!.id, ORIGIN)).searchParams.get('token');
  await send('/v1/admin/auth/set-password', 'POST', { token, password: PASSWORD });
  const res = await send('/v1/admin/auth/sign-in', 'POST', { email, password: PASSWORD });
  return { Cookie: res.headers.get('set-cookie')!.split(';')[0]! };
}

const PHONE_PASSWORD = 'phone password';

/** A customer who registered in the app, and their phone calling the API with the token it got. */
async function customer(name = 'Ravi Glass Works') {
  const mobile = `98${String(++next).padStart(8, '0')}`;
  const res = await send('/v1/app/register', 'POST', { name, phone: mobile, password: PHONE_PASSWORD });
  assert.equal(res.status, 201);
  const { token, customerId } = (await res.json()) as { token: string; customerId: string };
  const phone = (path: string, body?: unknown, auth = token) => send(`/v1/app${path}`, body === undefined ? 'GET' : 'POST', body, { Authorization: `Bearer ${auth}` });
  return { id: Number(customerId), phone, mobile };
}

const logIn = (phone: string, password: string) => send('/v1/app/login', 'POST', { phone, password });
const reason = async (res: Response) => [res.status, ((await res.json()) as { error: { message: string } }).error.message];

const order = (id: string) => ({
  id,
  number: 'VSC-0001',
  createdAt: '2026-11-10T10:00:00.000Z',
  customer: 'Site A',
  status: 'Placed',
  lines: [{ productId: 'p1', code: 'TGH-55', name: 'Handle', qty: 2, mrp: 450 }],
  total: 900,
});

const appUser = async (id: number) => ((await (await send('/v1/admin/app-users', 'GET', undefined, await staff('owner'))).json()) as AppUser[]).find((user) => user.id === id)!;

test('connect: the token from the admin opens the app routes, and nothing else does', { skip }, async () => {
  const { id, phone } = await customer();
  const res = await phone('/orders');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { customerId: String(id), orders: [], unread: 0 });
  assert.equal((await phone('/orders', undefined, 'not-the-token')).status, 401);
  assert.equal((await send('/v1/app/orders')).status, 401);
});

test('orders: a resent order is stored once, and the phone is told it arrived', { skip }, async () => {
  const { id, phone } = await customer();
  const body = { eventId: 'order:dev1:o1:2026', order: order('o1') };
  assert.equal((await phone('/orders', body)).status, 200);
  assert.equal((await phone('/orders', body)).status, 200);
  const { orders } = (await (await phone('/orders')).json()) as Orders;
  assert.deepEqual(orders.map((sent) => [sent.mobileEventId, sent.mobileOrderId, sent.status]), [['order:dev1:o1:2026', 'o1', 'Placed']]);
  assert.equal((await appUser(id)).orders, 1);
});

test('orders: another customer using the same event ID does not hide or replace this one', { skip }, async () => {
  const first = await customer('First');
  const second = await customer('Second');
  await first.phone('/orders', { eventId: 'same', order: order('a') });
  await second.phone('/orders', { eventId: 'same', order: order('b') });
  assert.equal(((await (await first.phone('/orders')).json()) as Orders).orders[0]!.mobileOrderId, 'a');
  assert.equal(((await (await second.phone('/orders')).json()) as Orders).orders[0]!.mobileOrderId, 'b');
});

test('orders: an order without lines is refused, naming the field', { skip }, async () => {
  const { phone } = await customer();
  const res = await phone('/orders', { eventId: 'empty', order: { ...order('o2'), lines: [] } });
  assert.equal(res.status, 400);
  assert.equal(((await res.json()) as { error: { field: string } }).error.field, 'order.lines');
});

test('profile and activity: staff see them; long text is cut, not refused, and extra fields are dropped', { skip }, async () => {
  const { id, phone } = await customer();
  const profile = { name: '  Ravi Kumar  ', business: 'x'.repeat(300), phone: '98200 00000' };
  assert.equal((await phone('/profile', { eventId: 'p1', profile })).status, 200);
  const activity = { eventId: 'a1', type: 'price_view', occurredAt: '2026-11-10T10:00:00.000Z', productId: 'p1', price: 450, extra: 'x'.repeat(5000) };
  assert.equal((await phone('/activity', activity)).status, 200);
  assert.equal((await phone('/activity', activity)).status, 200);

  const row = await appUser(id);
  assert.equal(row.name, 'Ravi Kumar');
  assert.equal(row.business.length, 200);
  assert.equal(row.email, '');
  assert.ok(row.profileUpdatedAt && row.lastSeenAt);
  assert.equal(row.views, 1);
  const [stored] = await sql`select body from app_events where device_id = ${id} and kind = 'activity'`;
  assert.deepEqual(stored!.body, { type: 'price_view', occurredAt: activity.occurredAt, productId: 'p1', price: 450 });
});

test('block and new password: a blocked phone is refused; a new password signs the phone out and works for the same customer', { skip }, async () => {
  const owner = await staff('owner');
  const { id, phone, mobile } = await customer();
  const blocked = await send(`/v1/admin/app-users/${id}`, 'PATCH', { blocked: true }, owner);
  assert.equal(((await blocked.json()) as AppUser).blocked, true);
  assert.equal((await phone('/orders')).status, 403);
  assert.deepEqual(await reason(await logIn(mobile, PHONE_PASSWORD)), [403, 'The shop has turned off this account. Please call the shop.']);
  await send(`/v1/admin/app-users/${id}`, 'PATCH', { blocked: false }, owner);

  assert.equal((await send(`/v1/admin/app-users/${id}`, 'PATCH', { password: 'a new password' }, owner)).status, 200);
  assert.equal((await phone('/orders')).status, 401);
  assert.equal((await logIn(mobile, PHONE_PASSWORD)).status, 401);
  const { token } = (await (await logIn(mobile, 'a new password')).json()) as { token: string };
  const res = await phone('/orders', undefined, token);
  assert.equal(res.status, 200);
  // The phone checks this ID on every sync, so it must not change with the token.
  assert.equal(((await res.json()) as Orders).customerId, String(id));
});

test('access: only Owners and Sales manage app users', { skip }, async () => {
  assert.equal((await send('/v1/admin/app-users')).status, 401);
  assert.equal((await send('/v1/admin/app-users', 'GET', undefined, await staff('catalogue'))).status, 403);
  assert.equal((await send('/v1/admin/app-users', 'GET', undefined, await staff('sales'))).status, 200);
  const { id } = await customer();
  assert.deepEqual(await reason(await send(`/v1/admin/app-users/${id}`, 'PATCH', { password: 'short' }, await staff('sales'))), [400, 'Use at least 8 characters.']);
  assert.equal((await send('/v1/admin/app-users/999999', 'PATCH', { blocked: true }, await staff('owner'))).status, 404);
});

test('web version: the browser may call the app routes from another address', { skip }, async () => {
  const res = await app.request('/v1/app/orders', {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:8091', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type' },
  });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.match(res.headers.get('access-control-allow-headers') ?? '', /authorization/);
});

test('register: one account per mobile number, however it is typed; the token opens the app routes', { skip }, async () => {
  const { id, phone, mobile } = await customer('Meera Interiors');
  assert.deepEqual(await (await phone('/orders')).json(), { customerId: String(id), orders: [], unread: 0 });
  const row = await appUser(id);
  assert.deepEqual([row.name, row.phone], ['Meera Interiors', mobile]);

  const again = await send('/v1/app/register', 'POST', { name: 'Someone else', phone: `+91 ${mobile.slice(0, 5)} ${mobile.slice(5)}`, password: 'another password' });
  assert.deepEqual(await reason(again), [409, 'This mobile number already has an account. Log in instead.']);
  assert.deepEqual(await reason(await send('/v1/app/register', 'POST', { name: 'X', phone: '12345', password: 'long enough' })), [400, 'Enter your 10-digit mobile number.']);
  assert.deepEqual(await reason(await send('/v1/app/register', 'POST', { name: 'X', phone: '9000000001', password: 'short' })), [400, 'Use at least 8 characters.']);
  assert.deepEqual(await reason(await send('/v1/app/register', 'POST', { name: ' ', phone: '9000000001', password: 'long enough' })), [400, 'Enter your name.']);
});

test('login: the right password gives this phone its own token, and the account’s other phones stay signed in; 5 wrong tries lock it; unknown numbers get the same answer', { skip }, async () => {
  const { id, phone, mobile } = await customer();
  const res = await logIn(`0${mobile}`, PHONE_PASSWORD);
  assert.equal(res.status, 200);
  const { token, customerId, profile } = (await res.json()) as { token: string; customerId: string; profile: { name: string; phone: string } };
  assert.deepEqual([customerId, profile.name, profile.phone], [String(id), 'Ravi Glass Works', mobile]);
  // Several phones per account: the first phone is still signed in.
  assert.equal((await phone('/orders')).status, 200);
  assert.equal((await phone('/orders', undefined, token)).status, 200);

  const wrong = 'Wrong mobile number or password. After 5 wrong tries, login is locked for 15 minutes.';
  assert.deepEqual(await reason(await logIn('9111111111', PHONE_PASSWORD)), [401, wrong]);
  for (let attempt = 0; attempt < 5; attempt++) assert.deepEqual(await reason(await logIn(mobile, 'not my password')), [401, wrong]);
  assert.deepEqual(await reason(await logIn(mobile, PHONE_PASSWORD)), [401, wrong]);
});

test('logout: this phone’s token stops working and it stops getting notifications; the account’s other phone carries on', { skip }, async () => {
  const { id, phone, mobile } = await customer();
  const fcm = `fcm-${id}:${'A'.repeat(140)}`;
  assert.equal((await phone('/push-token', { token: 'ExponentPushToken[logout]' })).status, 200);
  // A second phone on the same account, with its own FCM token.
  const { token: second } = (await (await logIn(mobile, PHONE_PASSWORD)).json()) as { token: string };
  assert.equal((await phone('/push-token', { token: fcm }, second)).status, 200);
  assert.deepEqual((await sql`select kind from device_tokens where account_id = ${id} order by kind`).map((row) => row.kind), ['expo', 'fcm']);
  assert.equal((await phone('/logout', {})).status, 200);
  assert.deepEqual(await reason(await phone('/orders')), [401, 'You were logged out. Log in again.']);
  assert.deepEqual((await sql`select token from device_tokens where account_id = ${id}`).map((row) => row.token), [fcm]);
  assert.equal((await phone('/orders', undefined, second)).status, 200);
  assert.equal((await logIn(mobile, PHONE_PASSWORD)).status, 200);
});

test('photo: the customer adds and replaces their photo; only Owners and Sales see it, never the public', { skip }, async () => {
  const mobile = `97${String(++next).padStart(8, '0')}`;
  const { token, customerId } = (await (await send('/v1/app/register', 'POST', { name: 'Photo Co', phone: mobile, password: PHONE_PASSWORD })).json()) as { token: string; customerId: string };
  const sharp = (await import('sharp')).default;
  const jpeg = async (r: number) => new Blob([new Uint8Array(await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r, g: 120, b: 200 } } }).jpeg().toBuffer())]);
  const put = (body: Blob | string, type: string, auth = token) =>
    app.request('/v1/app/photo', { method: 'PUT', body, headers: { 'Content-Type': type, Authorization: `Bearer ${auth}`, 'x-forwarded-for': '10.0.0.1' } });

  const owner = await staff('owner');
  assert.equal((await send(`/v1/admin/app-users/${customerId}/photo`, 'GET', undefined, owner)).status, 404);

  assert.equal((await put(await jpeg(10), 'image/jpeg', 'not-a-token')).status, 401);
  assert.equal((await put('hello', 'text/plain')).status, 400);
  assert.equal((await put(new Blob([new Uint8Array([1, 2, 3])]), 'image/jpeg')).status, 400);
  const first = await put(await jpeg(10), 'image/jpeg');
  assert.equal(first.status, 200);

  const listed = ((await (await send('/v1/admin/app-users', 'GET', undefined, owner)).json()) as { id: number; photoAt: string | null }[]).find((user) => user.id === Number(customerId))!;
  assert.ok(listed.photoAt);
  const photo = await send(`/v1/admin/app-users/${customerId}/photo`, 'GET', undefined, owner);
  assert.equal(photo.headers.get('content-type'), 'image/webp');
  const big = await sharp(Buffer.from(await photo.arrayBuffer())).metadata();
  assert.deepEqual([big.format, Math.max(big.width!, big.height!)], ['webp', 800]);
  const small = await sharp(Buffer.from(await (await send(`/v1/admin/app-users/${customerId}/photo?size=small`, 'GET', undefined, owner)).arrayBuffer())).metadata();
  assert.equal(Math.max(small.width!, small.height!), 240);

  // A new photo replaces the old one.
  assert.equal((await put(await jpeg(250), 'image/jpeg')).status, 200);
  assert.equal(Number(((await sql`select count(*) from app_user_photos where device_id = ${Number(customerId)}`)[0] as { count: string }).count), 1);

  assert.equal((await send(`/v1/admin/app-users/${customerId}/photo`, 'GET', undefined, await staff('sales'))).status, 200);
  assert.equal((await send(`/v1/admin/app-users/${customerId}/photo`, 'GET', undefined, await staff('catalogue'))).status, 403);
  assert.equal((await send(`/v1/admin/app-users/${customerId}/photo`)).status, 401);
});

test('delete account: personal details, sign-ins, phones and addresses go; orders stay as "Deleted account"; the number can sign up again', { skip }, async () => {
  const mobile = `98${String(++next).padStart(8, '0')}`;
  const res = await send('/v1/app/register', 'POST', { name: 'Leaving Glass', phone: mobile, password: PHONE_PASSWORD, city: 'Pune', addressLine: 'Shop 4', state: 'Maharashtra', pincode: '411001' });
  assert.equal(res.status, 201);
  const { token, customerId } = (await res.json()) as { token: string; customerId: string };
  const id = Number(customerId);
  const auth = { Authorization: `Bearer ${token}` };
  assert.equal((await send('/v1/app/orders', 'POST', { eventId: 'order:leaving:o1', order: order('o1') }, auth)).status, 200);
  assert.equal((await send('/v1/app/push-token', 'POST', { token: 'ExponentPushToken[leaving]' }, auth)).status, 200);

  const deleted = await send('/v1/app/account', 'DELETE', undefined, auth);
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { deleted: true });

  assert.equal((await send('/v1/app/orders', 'GET', undefined, auth)).status, 401, 'signed out everywhere');
  assert.equal((await logIn(mobile, PHONE_PASSWORD)).status, 401, 'the password no longer works');
  const [account] = await sql`select label, name, phone, email, city, address_line, login, password_hash, blocked from app_devices where id = ${id}`;
  assert.deepEqual(account, { label: 'Deleted account', name: '', phone: '', email: '', city: '', address_line: '', login: null, password_hash: null, blocked: true });
  const [left] = await sql`
    select (select count(*) from customer_addresses where account_id = ${id})::int as addresses,
      (select count(*) from device_tokens where account_id = ${id})::int as phones,
      (select count(*) from app_sessions where account_id = ${id})::int as sessions,
      (select count(*) from orders where device_id = ${id})::int as orders`;
  assert.deepEqual(left, { addresses: 0, phones: 0, sessions: 0, orders: 1 }, 'the order stays, for the shop’s tax records');
  assert.equal((await send('/v1/app/register', 'POST', { name: 'Back Again', phone: mobile, password: PHONE_PASSWORD })).status, 201, 'the number is free again');
});

test('delete account: the shop’s records lose the customer’s details once an order is finished and paid; tax invoices keep theirs', { skip }, async () => {
  const { id, phone } = await customer('Asha Mirrors');
  const { id: other, phone: otherPhone } = await customer('Asha Mirrors');
  for (const [send, name] of [[phone, 'a'], [phone, 'b'], [otherPhone, 'c']] as const)
    assert.equal((await send('/orders', { eventId: `order:clear:${name}`, order: { ...order(name), customer: 'Asha Mirrors', phone: '98220 12345', notes: 'Call Asha' } })).status, 200);
  const [done, open] = (await sql`select id, number from orders where device_id = ${id} order by id`) as unknown as { id: number; number: string }[];
  const [others] = await sql`select id, number from orders where device_id = ${other}`;
  await sql`update orders set delivery = '{"receiverName":"Asha"}', delivery_receiver_name = 'Asha', delivery_contact = '98220 12345', internal_note = 'Asha pays late', total = 900 where device_id in (${id}, ${other})`;
  await sql`update orders set status = 'delivered', bill_amount = 900 where id = ${done!.id}`;
  await sql`insert into order_payments (order_id, amount, method, paid_on, by) values (${done!.id}, 900, 'cash', current_date, 'Test')`;
  await sql`insert into sales_invoices (order_id, invoice_date, customer_name, billing_address, created_by, status, number, financial_year) values (${done!.id}, current_date, 'Asha Mirrors', 'Nashik', 'Test', 'posted', 'T-1', '26-27')`;
  const [record] = await sql`select customer_id as id from app_devices where id = ${id}`;
  await sql`update customers set phone = '98220 12345', gstin = '27ABCDE1234F1Z5', tags = '{vip}' where id = ${record!.id}`;
  await sql`insert into quotations (number, financial_year, quote_date, customer_id, customer_name, customer_phone, order_id, kind, details, created_by) values ('Q-1', '26-27', current_date, ${record!.id}, 'Asha Mirrors', '98220 12345', ${done!.id}, 'estimate', '{"buyerPhone":"98220 12345"}', 'Test')`;
  const copy = (number: string) => sql.json([{ number, customer: 'Asha Mirrors', phone: '98220 12345' }]);
  await sql`insert into activity_log (by, area, summary, to_path, after) values ('Test', 'orders', 'Marked 2 orders delivered', '/orders', ${copy(done!.number)}), ('Test', 'orders', 'Marked 2 orders packed', '/orders', ${copy(others!.number as string)})`;

  assert.equal((await send(`/v1/admin/app-users/${id}/account`, 'DELETE', undefined, await staff('owner'))).status, 200);

  const kept = async (orderId: number) => (await sql`select customer, phone, notes, internal_note, delivery, delivery_receiver_name, delivery_contact from orders where id = ${orderId}`)[0];
  const cleared = { customer: 'Deleted account', phone: '', notes: '', internal_note: null, delivery: null, delivery_receiver_name: '', delivery_contact: '' };
  const untouched = { customer: 'Asha Mirrors', phone: '98220 12345', notes: 'Call Asha', internal_note: 'Asha pays late', delivery: { receiverName: 'Asha' }, delivery_receiver_name: 'Asha', delivery_contact: '98220 12345' };
  const customerRecord = async () => (await sql`select name, phone, gstin, tags from customers where id = ${record!.id}`)[0];
  assert.deepEqual(await kept(done!.id), cleared);
  assert.deepEqual(await kept(open!.id), untouched, 'the shop can still deliver an open order');
  assert.equal((await customerRecord())!.name, 'Asha Mirrors');
  assert.deepEqual((await sql`select customer_name, billing_address from sales_invoices where number = 'T-1'`)[0], { customer_name: 'Asha Mirrors', billing_address: 'Nashik' });
  assert.deepEqual((await sql`select customer_name, customer_phone, details from quotations where number = 'Q-1'`)[0], { customer_name: 'Deleted account', customer_phone: '', details: {} });
  const history = await sql`select summary, after from activity_log where to_path = '/orders' or to_path = ${`/orders/${done!.id}`} order by id`;
  assert.deepEqual(history.map((row) => [row.summary, row.after === null]), [
    [`Order ${done!.number} placed in the app for Deleted account`, true],
    ['Marked 2 orders delivered', true],
    ['Marked 2 orders packed', false],
  ]);
  const alerts = async (orderId: number) => (await sql`select count(*)::int as n from notifications where staff_id is not null and entity_type = 'order' and entity_id = ${String(orderId)}`)[0]!.n;
  assert.equal(await alerts(done!.id), 0);

  // The rest goes by itself, the day after the open order is delivered and paid.
  await sql`update orders set status = 'delivered' where id = ${open!.id}`;
  await clearDeletedAccounts(sql);
  assert.deepEqual(await kept(open!.id), untouched, 'money is still owed');
  await sql`insert into order_payments (order_id, amount, method, paid_on, by) select id, total, 'cash', current_date, 'Test' from orders where id = ${open!.id}`;
  await clearDeletedAccounts(sql);
  assert.deepEqual(await kept(open!.id), cleared);
  assert.deepEqual(await customerRecord(), { name: 'Deleted account', phone: '', gstin: '', tags: [] });
  assert.deepEqual(await kept(others!.id as number), untouched, 'another customer of the same name is left alone');
});

test('delete account by the Owner: for a customer who asked without the app; Sales can’t', { skip }, async () => {
  const { id, phone, mobile } = await customer('Asked By Phone');
  assert.equal((await send(`/v1/admin/app-users/${id}/account`, 'DELETE', undefined, await staff('sales'))).status, 403);
  const res = await send(`/v1/admin/app-users/${id}/account`, 'DELETE', undefined, await staff('owner'));
  assert.equal(res.status, 200);
  const user = (await res.json()) as AppUser;
  assert.deepEqual([user.label, user.phone, user.blocked], ['Deleted account', '', true]);
  assert.equal((await phone('/orders')).status, 401, 'their app is signed out');
  assert.equal((await logIn(mobile, PHONE_PASSWORD)).status, 401);
  assert.equal((await send('/v1/admin/app-users/999999/account', 'DELETE', undefined, await staff('owner'))).status, 404);
});
