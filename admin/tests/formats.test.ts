import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_OPTIONS, formatBody, headingProblem, lookOf, optionsOf, pickFormat } from '../src/data/formats.ts';
import type { BillingSettings, InvoiceFormat } from '../src/data/types.ts';

const format = (id: string, document: InvoiceFormat['document'], extra: Partial<InvoiceFormat> = {}): InvoiceFormat => ({
  id,
  name: `Format ${id}`,
  document,
  layout: 'classic',
  paperSize: 'A4',
  heading: '',
  themeColor: '#2458e8',
  logo: null,
  signature: null,
  footer: '',
  declaration: '',
  terms: '',
  options: DEFAULT_OPTIONS,
  isDefault: false,
  builtIn: false,
  uses: 0,
  createdBy: 'Owner',
  createdAt: '2026-12-10T00:00:00Z',
  updatedBy: null,
  updatedAt: null,
  ...extra,
});

const formats = [format('1', 'invoice', { isDefault: true }), format('2', 'invoice'), format('3', 'estimate', { isDefault: true }), format('4', 'challan', { isDefault: true })];

test('formats: a bill prints in its own format, else its customer’s, else the default, never one of another kind', () => {
  assert.equal(pickFormat(formats, 'invoice')?.id, '1');
  assert.equal(pickFormat(formats, 'invoice', null, '2')?.id, '2');
  assert.equal(pickFormat(formats, 'invoice', '2', '1')?.id, '2');
  // An estimate format chosen for a tax invoice is passed over.
  assert.equal(pickFormat(formats, 'invoice', '3', null)?.id, '1');
  assert.equal(pickFormat(formats, 'estimate', '1', '2')?.id, '3');
  assert.equal(pickFormat(formats, 'challan')?.id, '4');
  assert.equal(pickFormat(null, 'invoice'), null);
});

test('formats: a challan never prints prices or balances; missing options take the defaults', () => {
  assert.deepEqual(optionsOf(format('9', 'challan', { options: { ...DEFAULT_OPTIONS, prices: true, balance: true } })), { ...DEFAULT_OPTIONS, prices: false, balance: false });
  assert.deepEqual(optionsOf(format('9', 'invoice', { options: { references: 'none' } as InvoiceFormat['options'] })), { ...DEFAULT_OPTIONS, references: 'none' });
  assert.deepEqual(optionsOf(null), DEFAULT_OPTIONS);
});

test('formats: headings can’t pass an estimate or challan off as a tax invoice, or the reverse', () => {
  assert.ok(headingProblem('estimate', 'Tax Invoice'));
  assert.ok(headingProblem('challan', 'BILL OF SUPPLY'));
  assert.ok(headingProblem('invoice', 'PROFORMA INVOICE'));
  assert.equal(headingProblem('estimate', 'PROFORMA INVOICE'), null);
  assert.equal(headingProblem('invoice', 'TAX INVOICE'), null);
  assert.equal(headingProblem('invoice', ''), null);
});

test('formats: a format lays its look over Invoice Settings, keeping their declaration when it has none', () => {
  const settings = { template: 'classic', paperSize: 'A4', heading: '', footer: 'Old footer', logo: '/v1/media/aaaaaaaaaaaaaaaaaaaaaaaa.webp', signature: null, themeColor: '#000000', declaration: 'Shop declaration', terms: 'Shop terms' } as unknown as BillingSettings;
  const look = lookOf(settings, format('5', 'invoice', { layout: 'compact', paperSize: 'A5', heading: 'RETAIL INVOICE', footer: 'Thanks', themeColor: '#be123c', terms: 'No returns' }));
  assert.deepEqual([look.template, look.paperSize, look.heading, look.footer, look.themeColor, look.declaration, look.terms, look.logo], ['compact', 'A5', 'RETAIL INVOICE', 'Thanks', '#be123c', 'Shop declaration', 'No returns', settings.logo]);
  assert.equal(lookOf(settings, null), settings);
  // What the editor sends: trimmed, with a challan's prices off.
  const body = formatBody({ ...format('6', 'challan'), name: '  Site Challan ', heading: ' DC ' });
  assert.deepEqual([body.name, body.heading, body.options.prices], ['Site Challan', 'DC', false]);
});
