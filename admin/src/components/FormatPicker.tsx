import { FloppyDiskIcon } from '@phosphor-icons/react';
import { Link } from 'react-router';

import { Button } from '@/components/Button';
import { SelectField } from '@/components/Field';
import { DOCUMENT_LABEL, PAPER_LABEL } from '@/data/formats';
import { readSession } from '@/data/session';
import type { FormatDocument, InvoiceFormat } from '@/data/types';

/** The picker's value for the bill's own delivery challan, whatever the challan format is called. */
export const CHALLAN = 'challan';

/**
 * Which billing format a document is shown and printed in. The one it prints in by default comes first; picking another
 * only changes the view until "Use for this bill" saves it (a look, never a figure, so a posted bill may change too).
 * With `challan`, the bill can also be printed as its delivery challan.
 */
export function FormatPicker({
  formats,
  document,
  saved,
  customer,
  value,
  onChange,
  onSave,
  saving = false,
  challan = false,
}: {
  formats: InvoiceFormat[] | null;
  document: Exclude<FormatDocument, 'challan'>;
  /** The format the document prints in now. */
  saved: InvoiceFormat | null;
  /** The customer's own format, marked in the list. */
  customer?: string | null;
  value: string;
  onChange: (value: string) => void;
  /** Saves the picked format on the document; left out when the person can't. */
  onSave?: (id: string) => void;
  saving?: boolean;
  challan?: boolean;
}) {
  const own = (formats ?? []).filter((format) => format.document === document);
  const challanFormat = (formats ?? []).find((format) => format.document === 'challan' && format.isDefault);
  const picked = value === CHALLAN ? challanFormat : own.find((format) => format.id === value);
  const owner = readSession()?.role === 'owner';
  const note = (format: InvoiceFormat) => [format.id === saved?.id ? 'this bill' : '', format.isDefault ? 'default' : '', format.id === customer ? 'customer’s' : ''].filter(Boolean).join(', ');
  return (
    <div className="row" style={{ gap: 'var(--space-3)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
      <SelectField
        label="Print as"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        style={{ minWidth: 260 }}
        options={[
          ...own.map((format) => ({ value: format.id, label: `${format.name}${note(format) ? ` (${note(format)})` : ''}` })),
          ...(challan && challanFormat ? [{ value: CHALLAN, label: `${challanFormat.name} (${DOCUMENT_LABEL.challan.toLowerCase()})` }] : []),
        ]}
        disabled={!formats}
      />
      {onSave && picked && value !== CHALLAN && picked.id !== saved?.id && (
        <Button icon={FloppyDiskIcon} loading={saving} onClick={() => onSave(picked.id)}>
          Use for This {document === 'estimate' ? 'Estimate' : 'Bill'}
        </Button>
      )}
      <span className="cell-sub" style={{ paddingBottom: 8 }}>
        {picked ? `Prints on ${PAPER_LABEL[value === CHALLAN ? (picked.paperSize === 'thermal' ? 'A4' : picked.paperSize) : picked.paperSize]}.` : ''} {owner && <Link to="/billing/formats">Billing Formats</Link>}
      </span>
    </div>
  );
}
