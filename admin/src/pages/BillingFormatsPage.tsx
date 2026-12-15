import { CopyIcon, PencilSimpleIcon, PlusIcon, StarIcon, SwatchesIcon, TrashIcon } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/Badge';
import { BillDocument } from '@/components/BillDocument';
import { FitPreview, sampleBill } from '@/components/BillPreview';
import { Button, IconButton } from '@/components/Button';
import { Card, CardHeader } from '@/components/Card';
import { ConfirmDialog } from '@/components/Dialog';
import { EmptyState } from '@/components/EmptyState';
import { Segmented, Switch, TextAreaField, TextField } from '@/components/Field';
import { ImagePicker } from '@/components/ImagePicker';
import { PageHeader } from '@/components/PageHeader';
import { useToast } from '@/components/useToast';
import { DEFAULT_HEADING, DEFAULT_OPTIONS, DOCUMENT_LABEL, LAYOUT_LABEL, OPTION_LABEL, PAPER_LABEL, formatBody, headingProblem, optionsOf } from '@/data/formats';
import { readSession } from '@/data/session';
import type { FormatDocument, FormatOptions, InvoiceFormat } from '@/data/types';
import { useData } from '@/data/useData';
import { useBilling } from '@/hooks/useBilling';
import { useFormats } from '@/hooks/useFormats';
import { ApiError, api } from '@/lib/api';
import { formatDateTime, plural } from '@/lib/format';

const THEMES = ['#2458e8', '#1d4ed8', '#0f766e', '#7c3aed', '#b45309', '#be123c', '#111827'];
const DOCUMENTS: FormatDocument[] = ['invoice', 'estimate', 'challan'];
const DOCUMENT_HINT: Record<FormatDocument, string> = {
  invoice: 'Tax invoices and counter bills. One is the default; a customer or a bill can have its own.',
  estimate: 'Estimates for orders and quotations. Never headed as a tax invoice.',
  challan: 'The goods and quantities sent, without prices or tax. Printed from any bill.',
};

type Draft = Omit<InvoiceFormat, 'id' | 'isDefault' | 'builtIn' | 'uses' | 'createdBy' | 'createdAt' | 'updatedBy' | 'updatedAt'> & { id?: string };
const blank = (document: FormatDocument = 'invoice'): Draft => ({
  name: '',
  document,
  layout: 'classic',
  paperSize: 'A4',
  heading: '',
  themeColor: THEMES[0]!,
  logo: null,
  signature: null,
  footer: '',
  declaration: '',
  terms: '',
  options: document === 'challan' ? { ...DEFAULT_OPTIONS, prices: false, balance: false, hsnSummary: false, bankDetails: false, amountInWords: false } : DEFAULT_OPTIONS,
});
const draftOf = (format: InvoiceFormat): Draft => ({
  id: format.id,
  name: format.name,
  document: format.document,
  layout: format.layout,
  paperSize: format.paperSize,
  heading: format.heading,
  themeColor: format.themeColor,
  logo: format.logo,
  signature: format.signature,
  footer: format.footer,
  declaration: format.declaration,
  terms: format.terms,
  options: optionsOf(format),
});

/**
 * Billing Formats: the named ways bills print. Owners make, change, copy, rename and delete them and choose the default for
 * each kind of document; the preview shows a sample bill in the format as it is being changed, before it is saved.
 */
export default function BillingFormatsPage() {
  const toast = useToast();
  const { db } = useData();
  const owner = readSession()?.role === 'owner';
  const { formats, setFormats, error } = useFormats();
  const { setup, error: setupError } = useBilling({ invoices: false });
  const [editing, setEditing] = useState<Draft | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [removing, setRemoving] = useState<InvoiceFormat | null>(null);
  const example = useMemo(() => (setup ? sampleBill(setup.settings) : null), [setup]);

  if (!formats || !setup || !example)
    return (
      <>
        <PageHeader title="Billing Formats" crumbs={[{ label: 'Billing', to: '/billing' }]} />
        <Card>
          <EmptyState icon={SwatchesIcon} title={error || setupError ? 'Couldn’t load the billing formats' : 'Loading…'}>
            {error ?? setupError}
          </EmptyState>
        </Card>
      </>
    );

  const saved = editing?.id ? formats.find((format) => format.id === editing.id) : undefined;
  const dirty = editing ? JSON.stringify(editing) !== JSON.stringify(saved ? draftOf(saved) : blank(editing.document)) : false;
  const shown: Draft | null = editing ?? (formats.find((format) => format.id === viewing) ?? formats.find((format) => format.isDefault && format.document === 'invoice') ?? null);
  const preview: InvoiceFormat | null = shown
    ? { id: shown.id ?? 'new', isDefault: false, builtIn: false, uses: 0, createdBy: '', createdAt: '', updatedBy: null, updatedAt: null, ...shown, options: optionsOf(shown) }
    : null;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setEditing((current) => (current ? { ...current, [key]: value } : current));
  const setOption = <K extends keyof FormatOptions>(key: K, value: FormatOptions[K]) => setEditing((current) => (current ? { ...current, options: { ...current.options, [key]: value } } : current));
  const headingError = editing ? headingProblem(editing.document, editing.heading) : null;

  const run = async (name: string, work: () => Promise<{ formats: InvoiceFormat[]; id?: string }>, done: string, then?: (answer: { formats: InvoiceFormat[]; id?: string }) => void) => {
    setBusy(name);
    setFailure(null);
    try {
      const answer = await work();
      setFormats(answer.formats);
      toast({ message: done });
      then?.(answer);
    } catch (problem) {
      if (problem instanceof ApiError && problem.field) setFailure(problem);
      else toast({ tone: 'error', message: problem instanceof Error ? problem.message : 'Something went wrong.' });
    } finally {
      setBusy(null);
    }
  };

  const save = () => {
    if (!editing) return;
    if (!editing.name.trim()) return setFailure(new ApiError('Name the format, e.g. Retail Invoice.', 'name'));
    if (headingError) return setFailure(new ApiError(headingError, 'heading'));
    const body = formatBody(editing);
    return run(
      'save',
      () => (editing.id ? api(`/billing/formats/${editing.id}`, 'PUT', body) : api('/billing/formats', 'POST', body)),
      editing.id ? `${body.name} saved.` : `${body.name} made.`,
      (answer) => {
        setViewing(editing.id ?? answer.id ?? null);
        setEditing(null);
      },
    );
  };

  const groups = DOCUMENTS.map((document) => ({ document, formats: formats.filter((format) => format.document === document) }));
  const fieldError = (field: string) => (failure?.field === field ? failure.message : null);

  return (
    <>
      <PageHeader
        title="Billing Formats"
        crumbs={[{ label: 'Billing', to: '/billing' }]}
        description="How bills, estimates and delivery challans print. A format changes the look and the parts shown, never an amount: every figure comes from the bill."
        actions={
          owner &&
          !editing && (
            <Button variant="primary" icon={PlusIcon} onClick={() => setEditing(blank())}>
              New Format
            </Button>
          )
        }
      />
      <div className="settings-split">
        <div className="stack-lg">
          {editing ? (
            <form
              noValidate
              className="stack-lg"
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <Card aria-labelledby="format-title">
                <CardHeader id="format-title" title={editing.id ? `Edit ${saved?.name ?? 'format'}` : 'New format'} description="The preview changes as you type. Nothing is saved until you press Save." />
                <div className="card__body stack">
                  <TextField label="Name" required value={editing.name} onChange={(event) => set('name', event.target.value)} error={fieldError('name')} maxLength={60} placeholder="e.g. Wholesale Invoice" />
                  <div className="field">
                    <span className="field__label">Prints</span>
                    <Segmented<FormatDocument>
                      label="Prints"
                      value={editing.document}
                      onChange={(document) =>
                        setEditing((current) => (current ? { ...current, document, options: document === 'challan' ? { ...current.options, prices: false, balance: false } : current.options.prices ? current.options : { ...current.options, prices: true } } : current))
                      }
                      options={DOCUMENTS.map((value) => ({ value, label: DOCUMENT_LABEL[value] }))}
                    />
                    <p className="field__hint">{fieldError('document') ?? DOCUMENT_HINT[editing.document]}</p>
                  </div>
                  <div className="field">
                    <span className="field__label">Design</span>
                    <Segmented<InvoiceFormat['layout']> label="Design" value={editing.layout} onChange={(value) => set('layout', value)} options={(['classic', 'modern', 'compact'] as const).map((value) => ({ value, label: LAYOUT_LABEL[value] }))} />
                    <p className="field__hint">Classic is the shop’s Tally layout; the customer’s app always shows it. A challan always prints in it.</p>
                  </div>
                  <div className="field">
                    <span className="field__label">Paper</span>
                    <Segmented<InvoiceFormat['paperSize']> label="Paper" value={editing.paperSize} onChange={(value) => set('paperSize', value)} options={(['A4', 'A5', 'thermal'] as const).map((value) => ({ value, label: PAPER_LABEL[value] }))} />
                  </div>
                  <TextField
                    label="Heading"
                    value={editing.heading}
                    onChange={(event) => set('heading', event.target.value.toUpperCase())}
                    maxLength={40}
                    placeholder={DEFAULT_HEADING[editing.document]}
                    error={headingError ?? fieldError('heading')}
                    hint={`Empty prints ${DEFAULT_HEADING[editing.document]}${editing.document === 'invoice' ? ' (BILL OF SUPPLY for a composition dealer)' : ''}.`}
                  />
                  <div className="field">
                    <span className="field__label" id="format-colour">
                      Colour
                    </span>
                    <div className="row" role="radiogroup" aria-labelledby="format-colour" style={{ gap: 8 }}>
                      {THEMES.map((color) => (
                        <button key={color} type="button" role="radio" aria-checked={editing.themeColor.toLowerCase() === color} aria-label={color} className="swatch" style={{ background: color }} onClick={() => set('themeColor', color)} />
                      ))}
                      <input className="swatch swatch--custom" type="color" aria-label="Another colour" value={editing.themeColor} onChange={(event) => set('themeColor', event.target.value)} />
                    </div>
                    <p className="field__hint">Used by the Modern and Compact designs.</p>
                  </div>
                  <div className="form-grid">
                    <ImagePicker label="Logo" value={editing.logo} onChange={(image) => set('logo', image)} hint="Empty uses the bill logo from before, else the app’s." />
                    <ImagePicker label="Signature" value={editing.signature} onChange={(image) => set('signature', image)} shape="wide" hint="Printed above Authorised Signatory." />
                  </div>
                </div>
              </Card>

              <Card aria-labelledby="parts-title">
                <CardHeader id="parts-title" title="What it shows" description="Turn off what a bill of this kind doesn’t need. The figures stay the same." />
                <div className="card__body stack">
                  <div className="field">
                    <span className="field__label">Reference boxes</span>
                    <Segmented<FormatOptions['references']>
                      label="Reference boxes"
                      value={editing.options.references}
                      onChange={(value) => setOption('references', value)}
                      options={[
                        { value: 'all', label: 'All, as Tally' },
                        { value: 'filled', label: 'Only those filled in' },
                        { value: 'none', label: 'None' },
                      ]}
                    />
                    <p className="field__hint">Delivery note, order and dispatch references, destination, terms of delivery.</p>
                  </div>
                  {(Object.keys(OPTION_LABEL) as (keyof typeof OPTION_LABEL)[])
                    .filter((key) => editing.document !== 'challan' || ['consignee', 'declaration', 'signature', 'jurisdiction'].includes(key))
                    .map((key) => (
                      <Switch key={key} label={OPTION_LABEL[key].label} description={OPTION_LABEL[key].hint} checked={editing.options[key]} onChange={(on) => setOption(key, on)} />
                    ))}
                </div>
              </Card>

              <Card aria-labelledby="words-title">
                <CardHeader id="words-title" title="Wording" description="Leave the declaration and terms empty to use GST and Invoice Settings’." />
                <div className="card__body stack">
                  <TextAreaField label="Declaration" value={editing.declaration} onChange={(event) => set('declaration', event.target.value)} rows={2} maxLength={500} placeholder={setup.settings.declaration} hint={editing.document === 'invoice' ? undefined : 'Estimates and challans print their own declaration, that they aren’t tax invoices.'} />
                  <TextAreaField label="Terms & conditions" value={editing.terms} onChange={(event) => set('terms', event.target.value)} rows={3} maxLength={1000} placeholder={setup.settings.terms || 'e.g. Goods once sold will not be taken back.'} />
                  <TextAreaField label="Footer" value={editing.footer} onChange={(event) => set('footer', event.target.value)} rows={2} maxLength={300} placeholder="e.g. Thank you for your business!" />
                </div>
              </Card>

              {failure && !['name', 'heading', 'document'].includes(failure.field ?? '') && (
                <p className="notice notice--warning" role="alert">
                  {failure.message}
                </p>
              )}
              <div className="row savebar-inline" style={{ justifyContent: 'flex-end' }}>
                <Button
                  onClick={() => {
                    setEditing(null);
                    setFailure(null);
                  }}
                >
                  {dirty ? 'Discard' : 'Close'}
                </Button>
                <Button type="submit" variant="primary" disabled={!dirty} loading={busy === 'save'}>
                  Save
                </Button>
              </div>
            </form>
          ) : (
            groups.map(({ document, formats: group }) => (
              <Card key={document} aria-labelledby={`formats-${document}`} className="table-card">
                <CardHeader id={`formats-${document}`} title={`${DOCUMENT_LABEL[document]} formats`} description={DOCUMENT_HINT[document]} />
                <ul className="format-list">
                  {group.map((format) => (
                    <li key={format.id} className={`format-list__row${shown?.id === format.id ? ' is-shown' : ''}`}>
                      <button type="button" className="format-list__main" onClick={() => setViewing(format.id)} aria-pressed={shown?.id === format.id}>
                        <span className="cell-title">{format.name}</span>
                        <span className="cell-sub">
                          {LAYOUT_LABEL[format.layout]} · {PAPER_LABEL[format.paperSize]} · {format.heading || DEFAULT_HEADING[format.document]}
                          {format.uses > 0 && ` · used by ${plural(format.uses, 'bill or customer', 'bills or customers')}`}
                          {format.updatedAt && ` · changed ${formatDateTime(format.updatedAt)} by ${format.updatedBy}`}
                        </span>
                      </button>
                      <span className="row" style={{ gap: 6 }}>
                        {format.isDefault && <Badge tone="success">Default</Badge>}
                        {format.builtIn && <Badge tone="neutral">Built in</Badge>}
                      </span>
                      {owner && (
                        <span className="row format-list__actions">
                          <IconButton icon={PencilSimpleIcon} label={`Edit ${format.name}`} onClick={() => setEditing(draftOf(format))} />
                          <IconButton
                            icon={CopyIcon}
                            label={`Duplicate ${format.name}`}
                            disabled={busy !== null}
                            onClick={() =>
                              run('copy', () => api(`/billing/formats/${format.id}/duplicate`, 'POST'), `Copied ${format.name}. Change the copy; the original stays as it is.`, (answer) => {
                                const copy = answer.formats.find((one) => one.id === answer.id);
                                if (copy) setEditing(draftOf(copy));
                              })
                            }
                          />
                          {!format.isDefault && (
                            <IconButton icon={StarIcon} label={`Make ${format.name} the default`} disabled={busy !== null} onClick={() => run('default', () => api(`/billing/formats/${format.id}/default`, 'POST'), `${format.name} is the default ${DOCUMENT_LABEL[format.document].toLowerCase()} format.`)} />
                          )}
                          {!format.builtIn && !format.isDefault && format.uses === 0 && <IconButton icon={TrashIcon} tone="danger" label={`Delete ${format.name}`} disabled={busy !== null} onClick={() => setRemoving(format)} />}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
                {owner && (
                  <div className="card__body">
                    <Button size="sm" icon={PlusIcon} onClick={() => setEditing(blank(document))}>
                      New {DOCUMENT_LABEL[document]} Format
                    </Button>
                  </div>
                )}
              </Card>
            ))
          )}
        </div>
        {preview && (
          <FitPreview width={preview.paperSize === 'thermal' && preview.document !== 'challan' ? 320 : preview.paperSize === 'A5' ? 760 : 1000}>
            <BillDocument
              invoice={example}
              settings={setup.settings}
              company={db.settings}
              format={preview}
              challan={preview.document === 'challan'}
              quote={preview.document === 'estimate' ? { title: preview.heading || 'ESTIMATE', label: 'Estimate No.', validUntil: example.invoiceDate } : undefined}
            />
          </FitPreview>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(removing)}
        title={`Delete ${removing?.name ?? 'this format'}?`}
        body="No bill or customer uses it, so nothing else changes. This can’t be undone; duplicate a format to make it again."
        confirmLabel="Delete Format"
        destructive
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const format = removing!;
          setRemoving(null);
          void run('delete', () => api(`/billing/formats/${format.id}`, 'DELETE'), `${format.name} deleted.`, () => setViewing(null));
        }}
      />
    </>
  );
}
