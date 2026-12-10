import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';

import { only, type Env } from './staff.ts';
import { jsonBody, parse } from './validate.ts';

/**
 * Billing formats (migration 046, docs/ERP-ROADMAP.md 5g): named ways for a bill to print. The shop keeps several (its
 * own Tally layout, a lighter retail bill, an estimate, a delivery challan…), picks one per bill or per customer, and has
 * one default for each kind of document. A format only changes how a document looks and which parts it shows: every
 * amount comes from the bill, so two formats of the same bill never disagree on a figure.
 */

export const DOCUMENTS = ['invoice', 'estimate', 'challan'] as const;
export type FormatDocument = (typeof DOCUMENTS)[number];

/** Which parts of a document print. `references`: every reference box (as Tally prints them), only those filled in, or none. */
export type FormatOptions = {
  references: 'all' | 'filled' | 'none';
  consignee: boolean;
  hsnSummary: boolean;
  bankDetails: boolean;
  balance: boolean;
  declaration: boolean;
  amountInWords: boolean;
  signature: boolean;
  discountColumn: boolean;
  discountAmountColumn: boolean;
  /** false for a delivery challan: goods and quantities only, no rates, amounts or tax. */
  prices: boolean;
  jurisdiction: boolean;
};

export const DEFAULT_OPTIONS: FormatOptions = {
  references: 'all',
  consignee: true,
  hsnSummary: true,
  bankDetails: true,
  balance: true,
  declaration: true,
  amountInWords: true,
  signature: true,
  discountColumn: true,
  discountAmountColumn: false,
  prices: true,
  jurisdiction: true,
};

/** A format's options with every part not set taken from the defaults (a challan never prints prices). */
export const optionsOf = (saved: unknown, document: FormatDocument): FormatOptions => {
  const options = { ...DEFAULT_OPTIONS, ...(saved && typeof saved === 'object' ? (saved as Partial<FormatOptions>) : {}) };
  return document === 'challan' ? { ...options, prices: false, balance: false } : options;
};

export type Format = {
  id: string;
  name: string;
  document: FormatDocument;
  layout: 'classic' | 'modern' | 'compact';
  paperSize: 'A4' | 'A5' | 'thermal';
  heading: string;
  themeColor: string;
  logo: string | null;
  signature: string | null;
  footer: string;
  declaration: string;
  terms: string;
  options: FormatOptions;
  isDefault: boolean;
  builtIn: boolean;
  /** Bills, estimates and customers that use it: a format in use can't be deleted. */
  uses: number;
  createdBy: string;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string | null;
};

/** Formats in the admin's shape, defaults first within each kind of document. */
export async function formats(sql: Sql | TransactionSql, where = sql`true`): Promise<Format[]> {
  const rows = await sql`
    select t.id::text as id, t.name, t.document, t.layout, t.paper_size as "paperSize", t.heading, t.theme_color as "themeColor", t.logo, t.signature,
      t.footer, t.declaration, t.terms, t.options, t.is_default as "isDefault", t.built_in as "builtIn",
      ((select count(*) from sales_invoices i where i.template_id = t.id) + (select count(*) from quotations q where q.template_id = t.id)
        + (select count(*) from customers c where c.invoice_template_id = t.id))::int as uses,
      t.created_by as "createdBy", t.created_at as "createdAt", t.updated_by as "updatedBy", t.updated_at as "updatedAt"
    from invoice_templates t where ${where}
    order by array_position(array['invoice', 'estimate', 'challan'], t.document), t.is_default desc, t.built_in desc, lower(t.name)`;
  return rows.map((row) => ({ ...row, options: optionsOf(row.options, row.document as FormatDocument) }) as unknown as Format);
}

/**
 * The format a document prints in: the one chosen for it, else its customer's (when it is for the same kind of
 * document), else the default for its kind. A chosen format of another kind (an invoice format on a challan) is passed
 * over, so an estimate is never headed as a tax invoice.
 */
export async function formatFor(sql: Sql | TransactionSql, document: FormatDocument, choice: { templateId?: number | string | null; customerId?: number | string | null } = {}) {
  const [row] = await sql`
    select t.id from invoice_templates t
    where t.document = ${document} and (
      t.id = ${choice.templateId ? Number(choice.templateId) : 0}
      or t.id = (select coalesce(c.invoice_template_id, 0) from customers c where c.id = coalesce((select merged_into from customers where id = ${choice.customerId ? Number(choice.customerId) : 0}), ${choice.customerId ? Number(choice.customerId) : 0}))
      or t.is_default)
    order by t.id = ${choice.templateId ? Number(choice.templateId) : 0} desc, t.is_default asc, t.id
    limit 1`;
  if (!row) return null;
  return (await formats(sql, sql`t.id = ${row.id}`))[0] ?? null;
}

const MEDIA = /^\/v1\/media\/[a-f0-9]{24}\.webp$/;
const Text = (max: number) => z.string().trim().max(max, `Use ${max} characters or fewer.`);
const Id = z.coerce.number().int().positive().max(2147483647);

const Options = z.object({
  references: z.enum(['all', 'filled', 'none'], 'Choose which reference boxes print.'),
  consignee: z.boolean(),
  hsnSummary: z.boolean(),
  bankDetails: z.boolean(),
  balance: z.boolean(),
  declaration: z.boolean(),
  amountInWords: z.boolean(),
  signature: z.boolean(),
  discountColumn: z.boolean(),
  discountAmountColumn: z.boolean(),
  prices: z.boolean(),
  jurisdiction: z.boolean(),
});

const FormatInput = z.object({
  name: Text(60).min(1, 'Name the format, e.g. Retail Invoice.'),
  document: z.enum(DOCUMENTS, 'Choose what it prints: invoice, estimate or delivery challan.'),
  layout: z.enum(['classic', 'modern', 'compact'], 'Choose a design.'),
  paperSize: z.enum(['A4', 'A5', 'thermal'], 'Choose a paper size.'),
  heading: Text(40).default(''),
  themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Choose a colour.'),
  logo: z.string().regex(MEDIA, 'Upload the logo as a photo.').nullable().default(null),
  signature: z.string().regex(MEDIA, 'Upload the signature as a photo.').nullable().default(null),
  footer: Text(300).default(''),
  declaration: Text(500).default(''),
  terms: Text(1000).default(''),
  options: Options,
});
type FormatInput = z.output<typeof FormatInput>;

/** A heading that would pass an estimate or challan off as a tax invoice (or the reverse) is refused. */
function checkHeading(input: FormatInput) {
  const heading = input.heading.toUpperCase();
  if (input.document !== 'invoice' && /TAX\s*INVOICE|BILL\s*OF\s*SUPPLY/.test(heading))
    throw new HTTPException(400, { message: `An ${input.document === 'estimate' ? 'estimate' : 'delivery challan'} can’t be headed “${input.heading}”: only a posted bill is a tax invoice.`, cause: { field: 'heading' } });
  if (input.document === 'invoice' && /ESTIMATE|PROFORMA|QUOTATION|CHALLAN/.test(heading))
    throw new HTTPException(400, { message: `A tax invoice format can’t be headed “${input.heading}”. Make it an estimate or challan format instead.`, cause: { field: 'heading' } });
}

const columns = (input: FormatInput, by: string) => ({
  name: input.name,
  document: input.document,
  layout: input.layout,
  paper_size: input.paperSize,
  heading: input.heading,
  theme_color: input.themeColor,
  logo: input.logo,
  signature: input.signature,
  footer: input.footer,
  declaration: input.declaration,
  terms: input.terms,
  options: input.options,
  updated_by: by,
});

/** A unique name for a copy: "Retail Invoice (copy)", "Retail Invoice (copy 2)", … */
async function copyName(tx: TransactionSql, name: string) {
  const base = `${name.slice(0, 50)} (copy`;
  for (let n = 1; n < 100; n += 1) {
    const candidate = n === 1 ? `${base})` : `${base} ${n})`;
    const [taken] = await tx`select 1 from invoice_templates where lower(name) = lower(${candidate})`;
    if (!taken) return candidate;
  }
  throw new HTTPException(409, { message: 'Too many copies of this format. Rename one first.' });
}

const nameTaken = (error: unknown) => error instanceof Error && 'constraint_name' in error && (error as { constraint_name?: string }).constraint_name === 'invoice_templates_name';
const audit = (tx: TransactionSql, by: string, summary: string) => tx`insert into activity_log ${tx({ by, area: 'settings', summary, to_path: '/billing/formats' })}`;

/** /v1/admin/billing/formats. Everyone who bills reads them; Owners make and change them. */
export function formatRoutes(sql: Sql) {
  const routes = new Hono<Env>();
  const owners = only('owner');

  routes.get('/', async (c) => c.json({ formats: await formats(sql) }));

  routes.post('/', owners, jsonBody(FormatInput), async (c) => {
    const input = c.req.valid('json');
    checkHeading(input);
    const by = c.get('staff').name;
    try {
      const id = await sql.begin(async (tx) => {
        const [row] = await tx`insert into invoice_templates ${tx({ ...columns(input, by), created_by: by, updated_by: null })} returning id`;
        await audit(tx, by, `Made the billing format ${input.name}`);
        return row!.id as number;
      });
      return c.json({ formats: await formats(sql), id: String(id) }, 201);
    } catch (error) {
      if (nameTaken(error)) throw new HTTPException(409, { message: `There’s already a format called ${input.name}.`, cause: { field: 'name' } });
      throw error;
    }
  });

  routes.put('/:id', owners, jsonBody(FormatInput), async (c) => {
    const id = parse(Id, c.req.param('id'));
    const input = c.req.valid('json');
    checkHeading(input);
    const by = c.get('staff').name;
    try {
      await sql.begin(async (tx) => {
        const [row] = await tx`select name, document, is_default from invoice_templates where id = ${id} for update`;
        if (!row) throw new HTTPException(404, { message: 'That format has been deleted.' });
        // A default stays a format of its kind, or its kind would be left without one.
        if (row.is_default && row.document !== input.document)
          throw new HTTPException(409, { message: `${row.name} is the default ${row.document} format. Make another one the default first.`, cause: { field: 'document' } });
        const [used] = await tx`select (select count(*) from sales_invoices where template_id = ${id}) + (select count(*) from quotations where template_id = ${id}) + (select count(*) from customers where invoice_template_id = ${id}) as uses`;
        if (row.document !== input.document && Number(used!.uses) > 0)
          throw new HTTPException(409, { message: `Bills or customers use ${row.name}, so it stays a ${row.document} format. Duplicate it to make a ${input.document} format.`, cause: { field: 'document' } });
        await tx`update invoice_templates set ${tx(columns(input, by))}, updated_at = now() where id = ${id}`;
        await audit(tx, by, row.name === input.name ? `Changed the billing format ${input.name}` : `Renamed the billing format ${row.name} to ${input.name}`);
      });
    } catch (error) {
      if (nameTaken(error)) throw new HTTPException(409, { message: `There’s already a format called ${input.name}.`, cause: { field: 'name' } });
      throw error;
    }
    return c.json({ formats: await formats(sql) });
  });

  // A copy to change, leaving the original as it is.
  routes.post('/:id/duplicate', owners, async (c) => {
    const id = parse(Id, c.req.param('id'));
    const by = c.get('staff').name;
    const copy = await sql.begin(async (tx) => {
      const [row] = await tx`select * from invoice_templates where id = ${id}`;
      if (!row) throw new HTTPException(404, { message: 'That format has been deleted.' });
      const name = await copyName(tx, row.name);
      const [made] = await tx`
        insert into invoice_templates ${tx({
          name,
          document: row.document,
          layout: row.layout,
          paper_size: row.paper_size,
          heading: row.heading,
          theme_color: row.theme_color,
          logo: row.logo,
          signature: row.signature,
          footer: row.footer,
          declaration: row.declaration,
          terms: row.terms,
          options: row.options,
          created_by: by,
        })} returning id`;
      await audit(tx, by, `Copied the billing format ${row.name} as ${name}`);
      return made!.id as number;
    });
    return c.json({ formats: await formats(sql), id: String(copy) }, 201);
  });

  routes.post('/:id/default', owners, async (c) => {
    const id = parse(Id, c.req.param('id'));
    const by = c.get('staff').name;
    await sql.begin(async (tx) => {
      const [row] = await tx`select name, document from invoice_templates where id = ${id} for update`;
      if (!row) throw new HTTPException(404, { message: 'That format has been deleted.' });
      await tx`update invoice_templates set is_default = false where document = ${row.document} and is_default and id <> ${id}`;
      await tx`update invoice_templates set is_default = true, updated_by = ${by}, updated_at = now() where id = ${id}`;
      await audit(tx, by, `Made ${row.name} the default ${row.document === 'challan' ? 'delivery challan' : row.document} format`);
    });
    return c.json({ formats: await formats(sql) });
  });

  // Only a format the shop added, that isn't a default and that nothing uses: bills printed in it keep it.
  routes.delete('/:id', owners, async (c) => {
    const id = parse(Id, c.req.param('id'));
    const by = c.get('staff').name;
    await sql.begin(async (tx) => {
      const [row] = await tx`select name, is_default, built_in from invoice_templates where id = ${id} for update`;
      if (!row) throw new HTTPException(404, { message: 'That format has already been deleted.' });
      if (row.built_in) throw new HTTPException(409, { message: `${row.name} is one of the formats the shop started with, so it stays. Change it instead.` });
      if (row.is_default) throw new HTTPException(409, { message: `${row.name} is a default format. Make another one the default first.` });
      const [used] = await tx`select (select count(*) from sales_invoices where template_id = ${id}) + (select count(*) from quotations where template_id = ${id}) + (select count(*) from customers where invoice_template_id = ${id}) as uses`;
      if (Number(used!.uses) > 0) throw new HTTPException(409, { message: `${row.name} is used by ${used!.uses} bill${Number(used!.uses) === 1 ? '' : 's'} or customer${Number(used!.uses) === 1 ? '' : 's'}, so it stays.` });
      await tx`delete from invoice_templates where id = ${id}`;
      await audit(tx, by, `Deleted the billing format ${row.name}`);
    });
    return c.json({ formats: await formats(sql) });
  });

  return routes;
}
