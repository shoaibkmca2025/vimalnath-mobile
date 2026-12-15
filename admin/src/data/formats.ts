import type { BillingSettings, FormatDocument, FormatOptions, InvoiceFormat } from './types.ts';

/** What prints when a format leaves a part unset (server/src/formats.ts DEFAULT_OPTIONS). */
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

export const DOCUMENT_LABEL: Record<FormatDocument, string> = { invoice: 'Tax invoice', estimate: 'Estimate', challan: 'Delivery challan' };
export const LAYOUT_LABEL: Record<InvoiceFormat['layout'], string> = { classic: 'Classic (Tally)', modern: 'Modern', compact: 'Compact' };
export const PAPER_LABEL: Record<InvoiceFormat['paperSize'], string> = { A4: 'A4', A5: 'A5', thermal: '80 mm thermal roll' };
/** The heading a document gets when its format leaves it empty. */
export const DEFAULT_HEADING: Record<FormatDocument, string> = { invoice: 'TAX INVOICE', estimate: 'ESTIMATE', challan: 'DELIVERY CHALLAN' };

/** Each part a format can show or hide, as the format editor lists them. */
export const OPTION_LABEL: Record<Exclude<keyof FormatOptions, 'references'>, { label: string; hint: string }> = {
  consignee: { label: 'Consignee (Ship to)', hint: 'Where the goods go, beside the buyer.' },
  hsnSummary: { label: 'HSN/SAC tax summary', hint: 'Taxable value and tax for each HSN and rate.' },
  bankDetails: { label: 'Bank details', hint: 'From GST Settings.' },
  balance: { label: 'Previous and current balance', hint: 'What the buyer owed before this bill, and after it.' },
  declaration: { label: 'Declaration and terms', hint: 'From GST Settings, unless this format has its own.' },
  amountInWords: { label: 'Amounts in words', hint: 'The total and the tax.' },
  signature: { label: 'Authorised signatory', hint: 'With the signature photo, if the format has one.' },
  discountColumn: { label: 'Disc. % column', hint: 'Each line’s discount.' },
  discountAmountColumn: { label: 'Discount amount column', hint: 'Each line’s discount in rupees.' },
  prices: { label: 'Prices, tax and totals', hint: 'Off for a delivery challan: goods and quantities only.' },
  jurisdiction: { label: 'Jurisdiction line', hint: 'e.g. Subject to Nashik jurisdiction.' },
};

/** A format's options with the challan rule applied: a challan never prints prices or balances. */
export const optionsOf = (format: Pick<InvoiceFormat, 'document' | 'options'> | null | undefined): FormatOptions => {
  const options = { ...DEFAULT_OPTIONS, ...(format?.options ?? {}) };
  return format?.document === 'challan' ? { ...options, prices: false, balance: false } : options;
};

/**
 * The format a document prints in, as the server picks it (formats.ts formatFor): the one chosen for it, else its
 * customer's, else the default for its kind. One of another kind is passed over, so an estimate is never headed as a tax
 * invoice and a challan never prints prices.
 */
export function pickFormat(formats: InvoiceFormat[] | null | undefined, document: FormatDocument, chosen?: string | null, customer?: string | null) {
  const own = (formats ?? []).filter((format) => format.document === document);
  return own.find((format) => format.id === chosen) ?? own.find((format) => format.id === customer) ?? own.find((format) => format.isDefault) ?? own[0] ?? null;
}

/**
 * Invoice Settings with a format laid over them: its design, paper, heading, look, and its own declaration and terms when
 * it has them. The shop's name, address, GSTIN and bank stay as GST Settings keep them.
 */
export function lookOf(settings: BillingSettings, format: InvoiceFormat | null | undefined): BillingSettings {
  if (!format) return settings;
  return {
    ...settings,
    template: format.layout,
    paperSize: format.paperSize,
    heading: format.heading,
    footer: format.footer,
    logo: format.logo ?? settings.logo,
    signature: format.signature ?? settings.signature,
    themeColor: format.themeColor,
    declaration: format.declaration || settings.declaration,
    terms: format.terms || settings.terms,
  };
}

/** A format as the editor sends it (server/src/formats.ts FormatInput). */
export const formatBody = (format: Pick<InvoiceFormat, 'name' | 'document' | 'layout' | 'paperSize' | 'heading' | 'themeColor' | 'logo' | 'signature' | 'footer' | 'declaration' | 'terms' | 'options'>) => ({
  name: format.name.trim(),
  document: format.document,
  layout: format.layout,
  paperSize: format.paperSize,
  heading: format.heading.trim(),
  themeColor: format.themeColor,
  logo: format.logo,
  signature: format.signature,
  footer: format.footer.trim(),
  declaration: format.declaration.trim(),
  terms: format.terms.trim(),
  options: optionsOf(format),
});

/** A heading that would pass one kind of document off as another (refused on the server too). */
export function headingProblem(document: FormatDocument, heading: string) {
  const text = heading.toUpperCase();
  if (document !== 'invoice' && /TAX\s*INVOICE|BILL\s*OF\s*SUPPLY/.test(text)) return 'Only a posted bill is a tax invoice: give this format another heading.';
  if (document === 'invoice' && /ESTIMATE|PROFORMA|QUOTATION|CHALLAN/.test(text)) return 'A tax invoice format can’t be headed as an estimate or challan.';
  return null;
}
