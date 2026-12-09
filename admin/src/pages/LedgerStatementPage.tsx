import {
  ArrowCounterClockwiseIcon,
  BooksIcon,
  DownloadSimpleIcon,
  HandCoinsIcon,
  NotePencilIcon,
  PrinterIcon,
  ShareNetworkIcon,
  WalletIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';

import { Button, IconButton } from '@/components/Button';
import { Card, CardHeader } from '@/components/Card';
import { ConfirmDialog } from '@/components/Dialog';
import { Drawer } from '@/components/Drawer';
import { EmptyState } from '@/components/EmptyState';
import { Segmented, SelectField, TextAreaField, TextField } from '@/components/Field';
import { GstRange } from '@/components/GstRange';
import { PageHeader } from '@/components/PageHeader';
import { useToast } from '@/components/useToast';
import { initialRange, resolveRange, type RangeState } from '@/data/gst';
import {
  AGEING_BUCKETS,
  LEDGER_METHODS,
  STATEMENT_HEADER,
  TYPE_LABEL,
  adjustmentId,
  balanceText,
  cancellable,
  formKey,
  statementRows,
  type LedgerParty,
  type LedgerSettings,
  type LedgerStatement,
  type OpenItem,
} from '@/data/ledger';
import { dayLabel, localDay } from '@/data/payments';
import { formatMoney, parseMoney } from '@/data/purchases';
import { useLedger } from '@/hooks/useLedger';
import { ApiError, api } from '@/lib/api';
import { downloadCsv, toCsv } from '@/lib/csv';

const r2 = (value: number) => Math.round(value * 100) / 100;

/** The period a statement opens with, from Ledger settings: this financial year, month, quarter, or from the beginning. */
function startRange(setting: LedgerSettings['ledgerDefaultPeriod'] | undefined): RangeState {
  if (setting === 'all') return { choice: 'custom', from: '2000-01-01', to: localDay() };
  return initialRange(setting === 'month' ? 'month' : setting === 'quarter' ? 'quarter' : 'fy');
}

/** /ledger/customers/:id and /ledger/suppliers/:id: one account's statement, its payments, adjustments and open bills. */
export default function LedgerStatementPage() {
  const params = useParams();
  const party: LedgerParty = params.party === 'suppliers' ? 'supplier' : 'customer';
  const id = Number(params.id);
  const { data: settings } = useLedger<LedgerSettings>('/settings');
  const [range, setRange] = useState<RangeState | null>(null);
  const current = range ?? startRange(settings?.ledgerDefaultPeriod);
  const period = resolveRange(current);
  const path = Number.isInteger(id) && id > 0 && period.from && period.to ? `/${party}s/${id}/statement?from=${period.from}&to=${period.to}` : null;
  const { data, error, reload } = useLedger<LedgerStatement>(path);
  const statement = data && data.account.id === id && data.account.party === party ? data : undefined;
  const toast = useToast();
  const [paying, setPaying] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [cancelling, setCancelling] = useState<{ kind: 'payment' | 'adjustment'; voucher: string; id: string; amount: number } | null>(null);
  const listName = party === 'customer' ? 'Customer Ledger' : 'Supplier Ledger';
  const listPath = party === 'customer' ? '/ledger/customers' : '/ledger/suppliers';

  const share = async () => {
    if (!statement) return;
    const business = statement.business.tradeName || statement.business.legalName || 'Vimalnath Sales Corporation';
    const text = `${business}: statement of account for ${statement.account.name}, ${dayLabel(statement.from)} to ${dayLabel(statement.to)}. Closing balance ${balanceText(party, statement.closing)}.`;
    const file = new File(['\ufeff', toCsv(STATEMENT_HEADER, statementRows(statement))], `statement-${statement.account.name.replace(/[^\w]+/g, '-').toLowerCase()}-${statement.to}.csv`, { type: 'text/csv' });
    try {
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ title: 'Statement of account', text, files: [file] });
      else if (navigator.share) await navigator.share({ title: 'Statement of account', text });
      else {
        await navigator.clipboard.writeText(text);
        toast({ message: 'Summary copied. Use Print / PDF to send the full statement.' });
      }
    } catch (problem) {
      if (problem instanceof DOMException && problem.name === 'AbortError') return;
      toast({ tone: 'error', message: 'Couldn’t share it from this browser. Use Print / PDF or Export CSV.' });
    }
  };

  return (
    <>
      <PageHeader
        title={statement?.account.name ?? 'Statement of account'}
        description={
          statement
            ? `${party === 'customer' ? 'Customer' : 'Supplier'} account · closing balance ${balanceText(party, statement.closing)} on ${dayLabel(statement.to)}`
            : 'Every bill, payment, return and adjustment with the balance after each.'
        }
        crumbs={[
          { label: 'Ledger', to: '/ledger' },
          { label: listName, to: listPath },
        ]}
        actions={
          <>
            <Button variant="primary" icon={party === 'customer' ? HandCoinsIcon : WalletIcon} disabled={!statement || statement.account.closed} onClick={() => setPaying(true)}>
              {party === 'customer' ? 'Receive Payment' : 'Make Payment'}
            </Button>
            <Button icon={NotePencilIcon} disabled={!statement || statement.account.closed} onClick={() => setAdjusting(true)}>
              Adjustment
            </Button>
            <Button icon={PrinterIcon} disabled={!statement} onClick={() => window.print()}>
              Print / PDF
            </Button>
            <Button icon={ShareNetworkIcon} disabled={!statement} onClick={() => void share()}>
              Share
            </Button>
            <Button
              icon={DownloadSimpleIcon}
              disabled={!statement}
              onClick={() => statement && downloadCsv(`statement-${statement.account.name.replace(/[^\w]+/g, '-').toLowerCase()}`, STATEMENT_HEADER, statementRows(statement))}
            >
              CSV
            </Button>
          </>
        }
      />
      <div className="stack-lg">
        <div className="no-print row-wrap" style={{ alignItems: 'flex-end', gap: 'var(--space-3)' }}>
          <GstRange value={current} onChange={setRange} />
          <Button size="sm" onClick={() => setRange({ choice: 'custom', from: '2000-01-01', to: localDay() })}>
            From the beginning
          </Button>
        </div>
        {statement ? (
          <>
            {statement.account.closed && (
              <p className="notice notice--warning no-print" style={{ margin: 0 }}>
                <WarningCircleIcon size={16} weight="bold" aria-hidden />
                <span>{party === 'customer' ? 'This account is closed. Reopen it in Ledger settings to record anything.' : 'This supplier is archived.'}</span>
              </p>
            )}
            <StatementDocument statement={statement} onCancel={setCancelling} />
            <div className="grid-2 no-print">
              <Card>
                <CardHeader title="How late" description={`As of ${dayLabel(statement.to)}, from each bill’s due date.`} />
                <table className="table">
                  <caption className="visually-hidden">Ageing</caption>
                  <tbody>
                    {AGEING_BUCKETS.map((bucket) => (
                      <tr key={bucket.key}>
                        <th scope="row" style={{ fontWeight: 400 }}>
                          {bucket.label}
                        </th>
                        <td className="num" style={{ textAlign: 'right' }}>
                          {formatMoney(statement.ageing[bucket.key])}
                        </td>
                      </tr>
                    ))}
                    {statement.ageing.advance > 0 && (
                      <tr>
                        <th scope="row" style={{ fontWeight: 400 }}>
                          Paid ahead
                        </th>
                        <td className="num" style={{ textAlign: 'right' }}>
                          {formatMoney(statement.ageing.advance)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </Card>
              <OpenBills items={statement.openItems} />
            </div>
          </>
        ) : (
          <Card>
            <EmptyState icon={BooksIcon} title={error ? 'Couldn’t load the statement' : 'Loading…'}>
              {error}
            </EmptyState>
          </Card>
        )}
      </div>
      {statement && (
        <>
          <PaymentDrawer
            open={paying}
            statement={statement}
            onClose={() => setPaying(false)}
            onSaved={(message) => {
              setPaying(false);
              toast({ message });
              reload();
            }}
          />
          <AdjustmentDrawer
            open={adjusting}
            statement={statement}
            onClose={() => setAdjusting(false)}
            onSaved={(message) => {
              setAdjusting(false);
              toast({ message });
              reload();
            }}
          />
          <CancelDrawer
            target={cancelling}
            onClose={() => setCancelling(null)}
            onDone={(message) => {
              setCancelling(null);
              toast({ message });
              reload();
            }}
          />
        </>
      )}
    </>
  );
}

/** The statement itself, as on screen and as printed: the shop's letterhead, the account, the period, every line. */
function StatementDocument({ statement, onCancel }: { statement: LedgerStatement; onCancel: (target: { kind: 'payment' | 'adjustment'; voucher: string; id: string; amount: number }) => void }) {
  const { account, business } = statement;
  const party = account.party;
  const shop = business.tradeName || business.legalName || 'Vimalnath Sales Corporation';
  return (
    <Card className="ledger-doc">
      {/* Page numbers on every printed page (Chrome's print margin boxes). */}
      <style>{`@media print { @page { size: A4; margin: 14mm 12mm 16mm; @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 9pt system-ui, sans-serif; color: #555; } @bottom-left { content: "${shop.replace(/"/g, '')} · Statement of account · ${account.name.replace(/["\\]/g, '')}"; font: 9pt system-ui, sans-serif; color: #555; } } }`}</style>
      <header className="ledger-doc__head">
        <div>
          <p className="ledger-doc__shop">{shop}</p>
          {business.legalName && business.tradeName && business.legalName !== business.tradeName && <p className="muted">{business.legalName}</p>}
          <p className="muted">{[business.address, business.pincode].filter(Boolean).join(' – ')}</p>
          <p className="muted">{[business.phone, business.email].filter(Boolean).join(' · ')}</p>
          {business.gstin && <p className="muted">GSTIN {business.gstin}</p>}
        </div>
        <div className="ledger-doc__title">
          <p className="ledger-doc__kind">Statement of Account</p>
          <p className="num">
            {dayLabel(statement.from)} to {dayLabel(statement.to)}
          </p>
        </div>
      </header>
      <div className="ledger-doc__party">
        <div>
          <p className="muted">{party === 'customer' ? 'Customer' : 'Supplier'}</p>
          <p style={{ fontWeight: 600 }}>{account.name}</p>
          {account.address && <p>{account.address}</p>}
          <p>{[account.phone, account.gstin ? `GSTIN ${account.gstin}` : ''].filter(Boolean).join(' · ')}</p>
        </div>
        <dl className="ledger-doc__totals">
          <div>
            <dt>Opening</dt>
            <dd className="num">{balanceText(party, statement.opening)}</dd>
          </div>
          <div>
            <dt>Debit</dt>
            <dd className="num">{formatMoney(statement.totals.debit)}</dd>
          </div>
          <div>
            <dt>Credit</dt>
            <dd className="num">{formatMoney(statement.totals.credit)}</dd>
          </div>
          <div>
            <dt>Closing</dt>
            <dd className="num" style={{ fontWeight: 700 }}>
              {balanceText(party, statement.closing)}
            </dd>
          </div>
        </dl>
      </div>
      <div className="table-scroll">
        <table className="table ledger-table">
          <caption className="visually-hidden">
            Statement of account for {account.name}, {dayLabel(statement.from)} to {dayLabel(statement.to)}
          </caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Voucher</th>
              <th scope="col">Type</th>
              <th scope="col">Particulars</th>
              <th scope="col" className="num">
                Debit
              </th>
              <th scope="col" className="num">
                Credit
              </th>
              <th scope="col" className="num">
                Balance
              </th>
              <th scope="col" className="no-print">
                <span className="visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr className="ledger-table__edge">
              <td className="num">{dayLabel(statement.from)}</td>
              <td />
              <td>Opening</td>
              <td>Balance brought forward</td>
              <td />
              <td />
              <td className="num">{balanceText(party, statement.opening)}</td>
              <td className="no-print" />
            </tr>
            {statement.lines.map((line) => {
              const adjustment = adjustmentId(line, statement.lines);
              const reversal = line.type.endsWith('_cancelled');
              return (
                <tr key={line.ref} className={reversal ? 'ledger-table__reversal' : undefined}>
                  <td className="num">{dayLabel(line.date)}</td>
                  <td className="mono">{line.link ? <Link to={line.link}>{line.voucher}</Link> : line.voucher}</td>
                  <td>{TYPE_LABEL[line.type] ?? line.type}</td>
                  <td>
                    {line.particulars}
                    {line.by && <span className="cell-sub no-print"> · {line.by}</span>}
                  </td>
                  <td className="num">{line.debit ? formatMoney(line.debit) : ''}</td>
                  <td className="num">{line.credit ? formatMoney(line.credit) : ''}</td>
                  <td className="num">{balanceText(party, line.balance)}</td>
                  <td className="no-print" style={{ textAlign: 'right' }}>
                    {cancellable(line, statement.lines) && (
                      <IconButton icon={ArrowCounterClockwiseIcon} label={`Cancel payment ${line.voucher}`} onClick={() => onCancel({ kind: 'payment', voucher: line.voucher, id: line.voucher, amount: line.debit || line.credit })} />
                    )}
                    {adjustment && <IconButton icon={ArrowCounterClockwiseIcon} label={`Cancel ${line.voucher}`} onClick={() => onCancel({ kind: 'adjustment', voucher: line.voucher, id: adjustment, amount: line.debit || line.credit })} />}
                  </td>
                </tr>
              );
            })}
            {!statement.lines.length && (
              <tr>
                <td colSpan={8} className="muted" style={{ textAlign: 'center' }}>
                  Nothing in this period.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="ledger-table__edge">
              <td className="num">{dayLabel(statement.to)}</td>
              <td />
              <td>Closing</td>
              <td>Balance carried forward</td>
              <td className="num">{formatMoney(statement.totals.debit)}</td>
              <td className="num">{formatMoney(statement.totals.credit)}</td>
              <td className="num">{balanceText(party, statement.closing)}</td>
              <td className="no-print" />
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="ledger-doc__foot">
        <p>
          {party === 'customer'
            ? 'Dr: amount due to us. Cr: amount paid ahead / due to you.'
            : 'Cr: amount we owe you. Dr: amount paid ahead / due to us.'}{' '}
          Overdue on {dayLabel(statement.to)}: {formatMoney(statement.ageing.overdue)}.
        </p>
        {statement.note && <p>{statement.note}</p>}
        <p className="muted">This is a computer-generated statement. Please report any difference within 15 days.</p>
      </div>
    </Card>
  );
}

function OpenBills({ items }: { items: OpenItem[] }) {
  return (
    <Card>
      <CardHeader title="Open bills" description="What is left on each bill after payments and credits, oldest due first." />
      {items.length ? (
        <div className="table-scroll">
          <table className="table">
            <caption className="visually-hidden">Open bills</caption>
            <thead>
              <tr>
                <th scope="col">Bill</th>
                <th scope="col">Due</th>
                <th scope="col" className="num">
                  Left
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.ref}>
                  <td>
                    {item.link ? <Link to={item.link}>{item.voucher}</Link> : item.voucher}
                    <div className="cell-sub">
                      {dayLabel(item.date)} · {formatMoney(item.amount)}
                    </div>
                  </td>
                  <td className="num">{item.due ? dayLabel(item.due) : <span className="muted">Not yet</span>}</td>
                  <td className="num">
                    <span className={item.due && item.due < localDay() ? 'money-late' : undefined}>{formatMoney(item.remaining)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted" style={{ padding: 'var(--space-4)' }}>
          Nothing open.
        </p>
      )}
    </Card>
  );
}

type Mode = 'oldest' | 'choose' | 'account';

/** Money received from a customer, or paid to a supplier, split across their open bills. */
function PaymentDrawer({ open, statement, onClose, onSaved }: { open: boolean; statement: LedgerStatement; onClose: () => void; onSaved: (message: string) => void }) {
  const party = statement.account.party;
  const bills = statement.openItems.filter((item) => item.id && (party === 'customer' ? item.kind === 'order' || item.kind === 'bill' : item.kind === 'purchase'));
  const owed = r2(bills.reduce((total, item) => total + item.remaining, 0));
  const blank = () => ({ key: formKey(), amount: party === 'customer' && owed > 0 ? String(owed) : '', method: party === 'customer' ? 'cash' : 'bank', paidOn: localDay(), reference: '', note: '', mode: 'oldest' as Mode, split: {} as Record<string, string> });
  const [form, setForm] = useState(blank);
  const [wasOpen, setWasOpen] = useState(open);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [repeat, setRepeat] = useState<string | null>(null);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(blank());
      setFailure(null);
    }
  }
  const amount = parseMoney(form.amount);
  const chosen = bills.map((item) => ({ item, amount: parseMoney(form.split[item.ref] ?? '', 0) })).filter((row) => row.amount > 0);
  const chosenTotal = r2(chosen.reduce((total, row) => total + row.amount, 0));
  const methods = party === 'customer' ? ['cash', 'upi', 'bank', 'cheque', 'card', 'other'] : ['cash', 'upi', 'bank', 'cheque', 'other'];

  const save = async (confirmDuplicate = false) => {
    if (!(amount > 0)) return setFailure(new ApiError('Enter an amount above ₹0.', 'amount'));
    if (form.mode === 'choose') {
      if (chosen.some((row) => row.amount > row.item.remaining + 0.001)) return setFailure(new ApiError('One of the bills is given more than it still owes.', 'allocations'));
      if (party === 'customer' ? chosenTotal !== r2(amount) : chosenTotal > r2(amount))
        return setFailure(new ApiError(`The bills add up to ${formatMoney(chosenTotal)}${party === 'customer' ? `, not ${formatMoney(amount)}` : `, more than ${formatMoney(amount)}`}.`, 'allocations'));
    }
    setBusy(true);
    setFailure(null);
    const base = { key: form.key, amount, method: form.method, paidOn: form.paidOn, reference: form.reference.trim(), note: form.note.trim(), confirmDuplicate };
    const allocations =
      form.mode !== 'choose'
        ? undefined
        : party === 'customer'
          ? chosen.map((row) => ({ kind: row.item.kind, id: Number(row.item.id), amount: row.amount }))
          : chosen.map((row) => ({ purchaseId: Number(row.item.id), amount: row.amount }));
    try {
      const answer = await api<{ vouchers: string[] }>(
        party === 'customer' ? `/ledger/customers/${statement.account.id}/receipts` : `/ledger/suppliers/${statement.account.id}/payments`,
        'POST',
        { ...base, ...(allocations ? { allocations } : {}), ...(party === 'supplier' ? { onAccount: form.mode === 'account' } : {}) },
      );
      onSaved(`${formatMoney(amount)} ${party === 'customer' ? 'received' : 'paid'} · ${answer.vouchers.join(', ')}`);
    } catch (problem) {
      const failed = problem instanceof ApiError ? problem : new ApiError('Couldn’t record it.');
      if (failed.field === 'duplicate') setRepeat(failed.message);
      else setFailure(failed);
    } finally {
      setBusy(false);
    }
  };
  const fieldError = (key: string) => (failure?.field === key ? failure.message : null);
  return (
    <Drawer
      open={open}
      title={party === 'customer' ? 'Receive a payment' : 'Make a payment'}
      description={
        party === 'customer'
          ? `${statement.account.name} owes ${formatMoney(owed)} on open bills. It is set against the oldest bills first unless you choose.`
          : `${formatMoney(owed)} is open on ${statement.account.name}’s bills. It pays the oldest first; anything beyond goes on account.`
      }
      dirty={Boolean(form.reference || form.note || Object.keys(form.split).length)}
      onClose={onClose}
      onSubmit={() => void save()}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy}>
            {party === 'customer' ? 'Record Receipt' : 'Record Payment'}
          </Button>
        </>
      }
    >
      <div className="stack">
        <TextField label="Amount" prefix="₹" inputMode="decimal" required value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} error={fieldError('amount')} />
        <SelectField label={party === 'customer' ? 'Paid by' : 'Paid with'} value={form.method} onChange={(event) => setForm({ ...form, method: event.target.value })} options={methods.map((value) => ({ value, label: LEDGER_METHODS[value]! }))} error={fieldError('method')} />
        <TextField label="Date" type="date" max={localDay()} value={form.paidOn} onChange={(event) => setForm({ ...form, paidOn: event.target.value })} error={fieldError('paidOn')} />
        <TextField label={form.method === 'cheque' ? 'Cheque number' : 'Reference'} value={form.reference} onChange={(event) => setForm({ ...form, reference: event.target.value })} maxLength={100} hint="Optional: UTR, cheque or receipt number." />
        <TextField label="Note" value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} maxLength={300} hint="Optional." />
        <Segmented<Mode>
          label="Set against"
          value={form.mode}
          onChange={(mode) => setForm({ ...form, mode })}
          options={[
            { value: 'oldest', label: 'Oldest bills first' },
            { value: 'choose', label: 'Choose bills' },
            ...(party === 'supplier' ? [{ value: 'account' as Mode, label: 'On account' }] : []),
          ]}
        />
        {form.mode === 'choose' && (
          <div className="stack" role="group" aria-label="Bills it pays">
            {bills.length ? (
              bills.map((item) => (
                <TextField
                  key={item.ref}
                  label={`${item.voucher} · ${formatMoney(item.remaining)} left`}
                  hint={item.due ? `Due ${dayLabel(item.due)}` : `Dated ${dayLabel(item.date)}`}
                  prefix="₹"
                  inputMode="decimal"
                  value={form.split[item.ref] ?? ''}
                  onChange={(event) => setForm({ ...form, split: { ...form.split, [item.ref]: event.target.value } })}
                />
              ))
            ) : (
              <p className="muted">No open bills.</p>
            )}
            <p className="field__hint">
              Chosen: {formatMoney(chosenTotal)}
              {party === 'supplier' && amount > chosenTotal ? ` · ${formatMoney(r2(amount - chosenTotal))} on account` : ''}
            </p>
            {fieldError('allocations') && <p className="field__error">{fieldError('allocations')}</p>}
          </div>
        )}
        {failure && !['amount', 'method', 'paidOn', 'allocations'].includes(failure.field ?? '') && (
          <p className="notice notice--warning" role="alert" style={{ margin: 0 }}>
            <WarningCircleIcon size={16} weight="bold" aria-hidden />
            <span>{failure.message}</span>
          </p>
        )}
      </div>
      <ConfirmDialog
        open={repeat !== null}
        title="Record it again?"
        body={repeat ?? ''}
        confirmLabel="Yes, it’s a second payment"
        onCancel={() => setRepeat(null)}
        onConfirm={() => {
          setRepeat(null);
          void save(true);
        }}
      />
    </Drawer>
  );
}

/** An opening balance or a journal adjustment, with what it is for. */
function AdjustmentDrawer({ open, statement, onClose, onSaved }: { open: boolean; statement: LedgerStatement; onClose: () => void; onSaved: (message: string) => void }) {
  const party = statement.account.party;
  const blank = () => ({ key: formKey(), kind: 'journal' as 'journal' | 'opening', side: (party === 'customer' ? 'credit' : 'debit') as 'debit' | 'credit', amount: '', date: localDay(), note: '' });
  const [form, setForm] = useState(blank);
  const [wasOpen, setWasOpen] = useState(open);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(blank());
      setFailure(null);
    }
  }
  const amount = parseMoney(form.amount);
  const sides =
    party === 'customer'
      ? [
          { value: 'debit', label: 'Debit: the customer owes more' },
          { value: 'credit', label: 'Credit: the customer owes less' },
        ]
      : [
          { value: 'credit', label: 'Credit: the shop owes more' },
          { value: 'debit', label: 'Debit: the shop owes less' },
        ];
  const save = async () => {
    if (!(amount > 0)) return setFailure(new ApiError('Enter an amount above ₹0.', 'amount'));
    if (!form.note.trim()) return setFailure(new ApiError('Say what it is for.', 'note'));
    setBusy(true);
    setFailure(null);
    try {
      const answer = await api<{ id: string }>('/ledger/adjustments', 'POST', { key: form.key, party, partyId: statement.account.id, kind: form.kind, side: form.side, amount, date: form.date, note: form.note.trim() });
      onSaved(`${form.kind === 'opening' ? 'Opening balance' : 'Adjustment'} ${form.kind === 'opening' ? 'OB' : 'JV'}-${answer.id} saved.`);
    } catch (problem) {
      setFailure(problem instanceof ApiError ? problem : new ApiError('Couldn’t save it.'));
    } finally {
      setBusy(false);
    }
  };
  const fieldError = (key: string) => (failure?.field === key ? failure.message : null);
  return (
    <Drawer
      open={open}
      title="Adjustment"
      description="For what no bill or payment records: a balance from before these books, a discount allowed, a write-off. It can be cancelled later, never deleted."
      dirty={Boolean(form.amount || form.note)}
      onClose={onClose}
      onSubmit={() => void save()}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        <Segmented<'journal' | 'opening'>
          label="Kind"
          value={form.kind}
          onChange={(kind) => setForm({ ...form, kind, ...(kind === 'opening' ? { side: party === 'customer' ? 'debit' : 'credit' } : {}) })}
          options={[
            { value: 'journal', label: 'Adjustment' },
            { value: 'opening', label: 'Opening balance' },
          ]}
        />
        {form.kind === 'opening' && party === 'supplier' && <p className="field__hint">A supplier’s opening balance is usually kept on the supplier record. Use this only if that is ₹0.</p>}
        <SelectField label="Side" value={form.side} onChange={(event) => setForm({ ...form, side: event.target.value as 'debit' | 'credit' })} options={sides} />
        <TextField label="Amount" prefix="₹" inputMode="decimal" required value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} error={fieldError('amount')} />
        <TextField label="Date" type="date" max={localDay()} value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} error={fieldError('date')} />
        <TextAreaField label="What it is for" required value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} maxLength={300} error={fieldError('note')} />
        {failure && !['amount', 'date', 'note'].includes(failure.field ?? '') && (
          <p className="notice notice--warning" role="alert" style={{ margin: 0 }}>
            <WarningCircleIcon size={16} weight="bold" aria-hidden />
            <span>{failure.message}</span>
          </p>
        )}
      </div>
    </Drawer>
  );
}

/** Cancelling a payment or an adjustment: it stays, and its reversal is posted today, with the reason. */
function CancelDrawer({ target, onClose, onDone }: { target: { kind: 'payment' | 'adjustment'; voucher: string; id: string; amount: number } | null; onClose: () => void; onDone: (message: string) => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [last, setLast] = useState(target);
  if (target !== last) {
    setLast(target);
    setReason('');
    setFailure(null);
  }
  const save = async () => {
    if (!target) return;
    if (!reason.trim()) return setFailure('Say why.');
    setBusy(true);
    try {
      if (target.kind === 'payment') await api('/ledger/payments/cancel', 'POST', { voucher: target.voucher, reason: reason.trim() });
      else await api(`/ledger/adjustments/${target.id}/cancel`, 'POST', { reason: reason.trim() });
      onDone(`${target.voucher} cancelled. Its reversal is on today’s date.`);
    } catch (problem) {
      setFailure(problem instanceof Error ? problem.message : 'Couldn’t cancel it.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Drawer
      open={target !== null}
      title={`Cancel ${target?.voucher ?? ''}`}
      description={
        target
          ? `${formatMoney(target.amount)}. It stays on the statement, and a reversal is posted today. ${target.kind === 'payment' ? 'Do this for a payment entered by mistake, or a cheque that bounced.' : ''}`
          : ''
      }
      dirty={Boolean(reason)}
      onClose={onClose}
      onSubmit={() => void save()}
      footer={
        <>
          <Button onClick={onClose}>Keep it</Button>
          <Button type="submit" variant="danger" loading={busy}>
            Cancel {target?.voucher}
          </Button>
        </>
      }
    >
      <TextAreaField label="Reason" required value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} error={failure} />
    </Drawer>
  );
}

