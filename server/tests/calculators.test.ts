import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

import type postgres from 'postgres';

import type { Seed, Section } from '../../admin/src/data/types.ts';
import { createApp } from '../src/app.ts';
import { calculatorRoutes } from '../src/calculators.ts';
import { importSeed } from '../src/import-data.ts';
import { migrate } from '../src/migrate.ts';
import { adminRoutes, issuePasswordLink } from '../src/staff.ts';
import { seed } from './seed-fixture.ts';
import { needsDatabase as skip, testDatabase } from './test-db.ts';

const ORIGIN = 'https://admin.example.com';
const PASSWORD = 'correct horse battery';
let app: ReturnType<typeof createApp>;
let sql: postgres.Sql;
let next = 0;

type Calculators = { cutlist: Seed['cutlist']; sections: Section[] };

testDatabase('calculators', async (client) => {
  sql = client;
  await migrate(sql);
  await importSeed(sql, seed);
  app = createApp({ adminOrigin: ORIGIN, production: false, trustProxy: true, checkDatabase: async () => 1, requestsPerMinute: 100000 });
  const admin = adminRoutes(sql, { adminOrigin: ORIGIN, production: false, trustProxy: true });
  admin.route('/', calculatorRoutes(sql));
  app.route('/v1/admin', admin);
});

const send = (route: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
  app.request(`/v1/admin${route}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.0.0.1', ...headers } });

async function staff(role: string) {
  const email = `staff${++next}@example.com`;
  const [row] = await sql`insert into staff_users (name, email, role) values (${`Staff ${next}`}, ${email}, ${role}) returning id`;
  const token = new URL(await issuePasswordLink(sql, row!.id, ORIGIN)).searchParams.get('token');
  await send('/auth/set-password', 'POST', { token, password: PASSWORD });
  const res = await send('/auth/sign-in', 'POST', { email, password: PASSWORD });
  return { Cookie: res.headers.get('set-cookie')!.split(';')[0]! };
}

const read = async () => (await (await send('/calculators', 'GET', undefined, await staff('sales'))).json()) as Calculators;
const reason = async (res: Response) => [res.status, ((await res.json()) as { error: { message: string } }).error.message];

test('read: the cutlist and bar sections come back exactly as imported', { skip }, async () => {
  assert.deepEqual(await read(), { cutlist: seed.cutlist, sections: seed.sections });
});

test('cutlist: card edits, renamed, reordered and new configurations are saved in order', { skip }, async () => {
  const { cutlist } = await read();
  const changed: Seed['cutlist'] = {
    systems: cutlist.systems.map((system) => (system.id === 'telescopic' ? { ...system, subtitle: 'Panels that travel together', photo: '/v1/media/0123456789abcdef01234567.webp' } : system)),
    configurations: {
      telescopic: [{ name: '2+0', image: '/media/t2.jpg' }, { name: '1+0 Sliding', image: '/media/c.jpg' }],
      synchronized: [{ name: '2+0 Synchro', image: '/media/s2.jpg' }],
      folding: [],
      shower: [{ name: 'Corner', image: '/media/sh.jpg' }],
    },
  };
  assert.equal((await send('/cutlist', 'PUT', { cutlist: changed }, await staff('catalogue'))).status, 204);
  assert.deepEqual((await read()).cutlist, changed);
});

test('cutlist: refused input says why and saves nothing', { skip }, async () => {
  const cookie = await staff('owner');
  const before = (await read()).cutlist;
  const tries = [
    [{ ...before, systems: before.systems.map((system, index) => (index ? system : { ...system, id: 'sliding' })) }, 'Invalid option: expected one of "telescopic"|"synchronized"|"folding"|"shower"'],
    [{ ...before, systems: before.systems.slice(1) }, 'Send all four systems. Reload the page and try again.'],
    [{ ...before, configurations: { ...before.configurations, folding: [{ name: '2 Door', image: '/media/a.jpg' }, { name: '2 Door', image: '/media/b.jpg' }] } }, 'Each configuration in a system needs a different name.'],
    [{ ...before, configurations: { ...before.configurations, folding: [{ name: '2 Door', image: 'javascript:alert(1)' }] } }, 'Choose a JPG, PNG or WebP photo.'],
  ] as const;
  for (const [cutlist, message] of tries) assert.deepEqual(await reason(await send('/cutlist', 'PUT', { cutlist }, cookie)), [400, message]);
  assert.deepEqual((await read()).cutlist, before);
});

test('bar sections: the library is saved whole, including additions, edits and removals', { skip }, async () => {
  const cookie = await staff('catalogue');
  const sections: Section[] = [
    { code: 'S-102', name: 'Interlock', system: 'Sliding', bar: 5800, dimensions: '38 × 25 mm', description: 'New.' },
    { ...seed.sections[0]!, name: 'Sliding frame (heavy)', bar: 6000 },
  ];
  assert.equal((await send('/bar-sections', 'PUT', { sections }, cookie)).status, 204);
  assert.deepEqual((await read()).sections, sections);
  assert.equal((await send('/bar-sections', 'PUT', { sections: [] }, cookie)).status, 204);
  assert.deepEqual((await read()).sections, []);
});

test('bar sections: the same code twice, or a bar length out of range, is refused', { skip }, async () => {
  const cookie = await staff('catalogue');
  const section = seed.sections[0]!;
  assert.deepEqual(await reason(await send('/bar-sections', 'PUT', { sections: [section, { ...section, code: section.code.toLowerCase() }] }, cookie)), [400, 'Two sections have the same code.']);
  assert.deepEqual(await reason(await send('/bar-sections', 'PUT', { sections: [{ ...section, bar: 499 }] }, cookie)), [400, 'Enter the standard bar length in mm, between 500 and 12,000.']);
  assert.deepEqual(await reason(await send('/bar-sections', 'PUT', { sections: [{ ...section, bar: 1500.5 }] }, cookie)), [400, 'Enter the standard bar length in mm, between 500 and 12,000.']);
});

test('access: everyone signed in reads; only Owners and Catalogue editors change', { skip }, async () => {
  assert.equal((await send('/calculators')).status, 401);
  const sales = await staff('sales');
  assert.equal((await send('/calculators', 'GET', undefined, sales)).status, 200);
  assert.equal((await send('/bar-sections', 'PUT', { sections: seed.sections }, sales)).status, 403);
  assert.equal((await send('/cutlist', 'PUT', { cutlist: seed.cutlist }, sales)).status, 403);
});

test('migration 037: the shower layouts are added once, and a list already there is left alone', { skip }, async () => {
  const migration = await readFile(new URL('../migrations/037_shower_layouts.sql', import.meta.url), 'utf8');
  const names = async () => (await read()).cutlist.configurations.shower.map((layout) => layout.name);
  await sql`delete from cutlist_configurations where system_id = 'shower'`;
  await sql`insert into cutlist_configurations (system_id, name, image, sort_order) values ('shower', 'Corner', '/media/sh.jpg', 0)`;
  await sql.unsafe(migration);
  assert.deepEqual(await names(), ['Corner']);

  await sql`delete from cutlist_configurations where system_id = 'shower'`;
  await sql.unsafe(migration);
  await sql.unsafe(migration);
  assert.deepEqual(await names(), ['Fix + Door', 'Fix + Door + Fix', 'L Type: Fix + Door + Back Fix', 'Fix + Door + Door + Fix + Back Fix']);
});

test('migration 038: the shower photo fills an empty one only, and Door and Double Door go first, once', { skip }, async () => {
  const migration = await readFile(new URL('../migrations/038_shower_photo_and_doors.sql', import.meta.url), 'utf8');
  const shower = async () => {
    const { cutlist } = await read();
    return { photo: cutlist.systems.find((system) => system.id === 'shower')!.photo, names: cutlist.configurations.shower.map((layout) => layout.name) };
  };
  await sql`update cutlist_systems set photo = null where id = 'shower'`;
  await sql.unsafe(migration);
  await sql.unsafe(migration);
  assert.deepEqual(await shower(), {
    photo: '/media/images/shower-cubicle-photo.webp',
    names: ['Door', 'Double Door', 'Fix + Door', 'Fix + Door + Fix', 'L Type: Fix + Door + Back Fix', 'Fix + Door + Door + Fix + Back Fix'],
  });

  await sql`update cutlist_systems set photo = '/v1/media/0123456789abcdef01234567.webp' where id = 'shower'`;
  await sql.unsafe(migration);
  assert.equal((await shower()).photo, '/v1/media/0123456789abcdef01234567.webp');
});

test('migration 039: the flat shower drawings become the 3D pictures, and an uploaded picture stays', { skip }, async () => {
  const migration = await readFile(new URL('../migrations/039_shower_3d_pictures.sql', import.meta.url), 'utf8');
  await sql`update cutlist_configurations set image = '/v1/media/0123456789abcdef01234567.webp' where system_id = 'shower' and name = 'Fix + Door + Fix'`;
  await sql.unsafe(migration);
  const pictures = Object.fromEntries((await read()).cutlist.configurations.shower.map((layout) => [layout.name, layout.image]));
  assert.deepEqual(pictures, {
    Door: '/media/images/shower/3d/door.jpg',
    'Double Door': '/media/images/shower/3d/double-door.jpg',
    'Fix + Door': '/media/images/shower/3d/fix-door.jpg',
    'Fix + Door + Fix': '/v1/media/0123456789abcdef01234567.webp',
    'L Type: Fix + Door + Back Fix': '/media/images/shower/3d/l-fix-door.jpg',
    'Fix + Door + Door + Fix + Back Fix': '/media/images/shower/3d/l-fix-door-door-fix.jpg',
  });
});

test('migration 040: the 3D shower pictures become the hinged-door ones, once, and an uploaded picture stays', { skip }, async () => {
  const migration = await readFile(new URL('../migrations/040_shower_hinged_pictures.sql', import.meta.url), 'utf8');
  await sql.unsafe(migration);
  await sql.unsafe(migration);
  const pictures = Object.fromEntries((await read()).cutlist.configurations.shower.map((layout) => [layout.name, layout.image]));
  assert.deepEqual(pictures, {
    Door: '/media/images/shower/hinged/door.jpg',
    'Double Door': '/media/images/shower/hinged/double-door.jpg',
    'Fix + Door': '/media/images/shower/hinged/fix-door.jpg',
    'Fix + Door + Fix': '/v1/media/0123456789abcdef01234567.webp',
    'L Type: Fix + Door + Back Fix': '/media/images/shower/hinged/l-fix-door.jpg',
    'Fix + Door + Door + Fix + Back Fix': '/media/images/shower/hinged/l-fix-door-door-fix.jpg',
  });
});

test('migration 041: the drawn shower tiles replace the hinged-door pictures and the last layout becomes the T Type, once', { skip }, async () => {
  const migration = await readFile(new URL('../migrations/041_shower_drawn_tiles.sql', import.meta.url), 'utf8');
  await sql.unsafe(migration);
  await sql.unsafe(migration);
  const layouts = (await read()).cutlist.configurations.shower.map((layout) => [layout.name, layout.image]);
  assert.deepEqual(layouts, [
    ['Door', '/media/images/shower/tiles/door.jpg'],
    ['Double Door', '/media/images/shower/tiles/double-door.jpg'],
    ['Fix + Door', '/media/images/shower/tiles/fix-door.jpg'],
    ['Fix + Door + Fix', '/v1/media/0123456789abcdef01234567.webp'],
    ['L Type: Fix + Door + Back Fix', '/media/images/shower/tiles/l-type.jpg'],
    ['T Type: Fix + Door + Door + Fix + Back Fix', '/media/images/shower/tiles/t-type.jpg'],
  ]);
});

test('migration 042: the shower system becomes the Shower Enclosure with the redrawn pictures, once, and staff changes stay', { skip }, async () => {
  const migration = await readFile(new URL('../migrations/042_shower_enclosure.sql', import.meta.url), 'utf8');
  const shower = async () => {
    const { cutlist } = await read();
    const system = cutlist.systems.find((entry) => entry.id === 'shower')!;
    return { name: system.name, subtitle: system.subtitle, layouts: cutlist.configurations.shower.map((layout) => [layout.name, layout.image]) };
  };
  await sql`update cutlist_systems set name = '16 × 35 Shower Cubicle', subtitle = 'Glass shower enclosure' where id = 'shower'`;
  await sql.unsafe(migration);
  await sql.unsafe(migration);
  assert.deepEqual(await shower(), {
    name: 'Shower Enclosure',
    subtitle: 'Hinged glass doors',
    layouts: [
      ['Door', '/media/images/shower/enclosure/door.jpg'],
      ['Double Door', '/media/images/shower/enclosure/double-door.jpg'],
      ['Fix + Door', '/media/images/shower/enclosure/fix-door.jpg'],
      ['Fix + Door + Fix', '/v1/media/0123456789abcdef01234567.webp'],
      ['L Type: Fix + Door + Back Fix', '/media/images/shower/enclosure/l-type.jpg'],
      ['T Type: Fix + Door + Door + Fix + Back Fix', '/media/images/shower/enclosure/t-type.jpg'],
    ],
  });

  await sql`update cutlist_systems set name = 'Glass Shower', subtitle = 'Frameless' where id = 'shower'`;
  await sql.unsafe(migration);
  const { name, subtitle } = await shower();
  assert.deepEqual({ name, subtitle }, { name: 'Glass Shower', subtitle: 'Frameless' });
});

test('migration 047: the Shower Enclosure becomes the 16 × 35 Shower Enclosure, once, and a name staff chose stays', { skip }, async () => {
  const migration = await readFile(new URL('../migrations/047_shower_enclosure_16x35.sql', import.meta.url), 'utf8');
  const name = async () => (await read()).cutlist.systems.find((entry) => entry.id === 'shower')!.name;
  await sql`update cutlist_systems set name = 'Shower Enclosure' where id = 'shower'`;
  await sql.unsafe(migration);
  await sql.unsafe(migration);
  assert.equal(await name(), '16 × 35 Shower Enclosure');
  await sql`update cutlist_systems set name = 'Glass Shower' where id = 'shower'`;
  await sql.unsafe(migration);
  assert.equal(await name(), 'Glass Shower');
});

test('migration 043: the 3D renders replace the drawn shower pictures, once, and an uploaded picture stays', { skip }, async () => {
  const migration = await readFile(new URL('../migrations/043_shower_3d_renders.sql', import.meta.url), 'utf8');
  await sql.unsafe(migration);
  await sql.unsafe(migration);
  const layouts = (await read()).cutlist.configurations.shower.map((layout) => [layout.name, layout.image]);
  assert.deepEqual(layouts, [
    ['Door', '/media/images/shower/shower_door_01.webp'],
    ['Double Door', '/media/images/shower/shower_double_door_02.webp'],
    ['Fix + Door', '/media/images/shower/shower_fix_door_03.webp'],
    ['Fix + Door + Fix', '/v1/media/0123456789abcdef01234567.webp'],
    ['L Type: Fix + Door + Back Fix', '/media/images/shower/shower_l_type_05.webp'],
    ['T Type: Fix + Door + Door + Fix + Back Fix', '/media/images/shower/shower_t_type_06.webp'],
  ]);
});
