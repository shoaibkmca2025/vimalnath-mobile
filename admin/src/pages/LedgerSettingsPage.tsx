import { BooksIcon, DownloadSimpleIcon, LockIcon, LockOpenIcon, PlusIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { Link } from 'react-router';

import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card, CardHeader } from '@/components/Card';
import { Drawer } from '@/components/Drawer';
import { EmptyState } from '@/components/EmptyState';
import { SelectField, TextAreaField, TextField } from '@/components/Field';
import { PageHeader } from '@/components/PageHeader';
import { useToast } from '@/components/useToast';
import { financialYear } from '@/data/gst';
import { AGEING_BUCKETS, TYPE_LABEL, balanceText, formKey, type JournalEntry, type LedgerAccount, type LedgerAdjustment, type LedgerSettings } from '@/data/ledger';
import { dayLabel, localDay } from '@/data/payments';
import { formatMoney, parseMoney } from '@/data/purchases';
import { useLedger } from '@/hooks/useLedger';
import { ApiError, api } from '@/lib/api';
import { downloadCsv } from '@/lib/csv';

/** /ledger/settings: statement options, opening balances, closing and reopening accounts, exports. Owner and Accountant. */
export default function LedgerSettingsPage() {
  const toast = useToast();
  const settings = useLedger<LedgerSettings>('/settings');
  const customers = useLedger<LedgerAccount[]>('/accounts?party=customer&closed=1');
  const suppliers = useLedger<LedgerAccount[]>('/accounts?party=supplier&closed=1');
  const openings = useLedger<LedgerAdjustment[]>('/adjustments?party=customer');
  const supplierAdjustments = useLedger<LedgerAdjustment[]>('/adjustments?party=supplier');
  const [opening, setOpening] = useState(false);
  const [closing, setClosing] = useState('');
  const [busy, setBusy] = useState(false);
  const fy = financialYear(localDay());

  const setClosed = async (account: LedgerAccount, closed: boolean) => {
    setBusy(true);
    try {
      await api(`/ledger/customers/${account.id}/closed`, 'PUT', { closed });
      toast({ message: `${account.name}’s account ${closed ? 'closed' : 'reopened'}.` });
      setClosing('');
      customers.reload();
    } catch (problem) {
      toast({ tone: 'error', message: problem instanceof Error ? problem.message : 'Couldn’t change it.' });
    } finally {
      setBusy(false);
    }
  };

  const exportDayBook = async () => {
    try {
      const { entries } = await api<{ entries: JournalEntry[] }>(`/ledger/reports/journal?from=${fy.from}&to=${localDay()}`);
      downloadCsv(
        `vimalnath-ledger-${fy.label}`,
        ['Date', 'Account', 'Party', 'Voucher', 'Type', 'Particulars', 'Debit', 'Credit'],
        entries.map((entry) => [entry.date, entry.name, entry.party, entry.voucher, TYPE_LABEL[entry.type], entry.particulars, entry.debit || '', entry.credit || '']),
      );
    } catch (problem) {
      toast({ tone: 'error', message: problem instanceof Error ? problem.message : 'Couldn’t export it.' });
    }
  };
  const exportAccounts = (accounts: LedgerAccount[], name: string) =>
    downloadCsv(
      `vimalnath-${name}-balances`,
      ['Account', 'Phone', 'GSTIN', 'Closed', 'Debit', 'Credit', 'Balance', ...AGEING_BUCKETS.map((bucket) => bucket.label), 'Last entry'],
      accounts.map((account) => [account.name, account.phone, account.gstin, account.closed ? 'yes' : '', account.debit, account.credit, balanceText(account.party, account.balance), ...AGEING_BUCKETS.map((bucket) => account.ageing[bucket.key]), account.lastEntry]),
    );

  const closed = (customers.data ?? []).filter((account) => account.closed);
  const settled = (customers.data ?? []).filter((account) => !account.closed && account.balance === 0).sort((a, b) => a.name.localeCompare(b.name));
  const activeOpenings = [...(openings.data ?? []), ...(supplierAdjustments.data ?? [])].filter((row) => row.kind === 'opening' && !row.cancelledAt);

  return (
    <>
      <PageHeader title="Ledger Settings" description="How statements look, balances brought in from before these books, and accounts that are closed." crumbs={[{ label: 'Ledger', to: '/ledger' }]} />
      <div className="stack-lg">
        {settings.data ? <StatementSettings value={settings.data} onSaved={settings.reload} /> : <Card><EmptyState icon={BooksIcon} title={settings.error ? 'Couldn’t load the settings' : 'Loading…'}>{settings.error}</EmptyState></Card>}

        <Card>
          <CardHeader
            title="Financial year"
            description={`Statements and reports open on the current financial year, ${dayLabel(fy.from)} to ${dayLabel(fy.to)} (${fy.label}), unless set otherwise above. Balances carry forward from year to year by themselves: nothing needs closing at year end.`}
          />
        </Card>

        <Card>
          <CardHeader
            title="Opening balances"
            description="What a customer owed before these books started. A supplier’s opening balance is kept on the supplier record (Purchases → Suppliers). One at a time per account; to change one, cancel it from the account’s statement and enter the new one."
            action={
              <Button size="sm" icon={PlusIcon} onClick={() => setOpening(true)} disabled={!customers.data}>
                Opening Balance
              </Button>
            }
          />
          {activeOpenings.length ? (
            <ol className="list">
              {activeOpenings.map((row) => (
                <li key={row.id} className="list-row">
                  <span className="list-row__main">
                    <Link to={`/ledger/${row.party}s/${row.partyId}`} className="list-row__title">
                      {row.name}
                    </Link>
                    <span className="list-row__meta">
                      OB-{row.id} · {dayLabel(row.date)} · {row.note} · {row.createdBy}
                    </span>
                  </span>
                  <span className="num" style={{ fontWeight: 600 }}>
                    {formatMoney(row.debit || row.credit)} {row.debit ? 'Dr' : 'Cr'}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted" style={{ padding: 'var(--space-4)' }}>
              No opening balances entered in the Ledger.
            </p>
          )}
        </Card>

        <Card>
          <CardHeader title="Closed customer accounts" description="A settled account can be closed: it leaves the ledger lists and takes no new payments, and its history stays. Reopen it at any time." />
          <div className="stack" style={{ padding: 'var(--space-4)' }}>
            <div className="row-wrap" style={{ alignItems: 'flex-end', gap: 'var(--space-3)' }}>
              <SelectField
                label="Close a settled account"
                value={closing}
                onChange={(event) => setClosing(event.target.value)}
                options={[{ value: '', label: settled.length ? 'Choose a customer with ₹0 balance' : 'No settled accounts' }, ...settled.map((account) => ({ value: String(account.id), label: account.name }))]}
              />
              <Button icon={LockIcon} disabled={!closing || busy} onClick={() => void setClosed(settled.find((account) => String(account.id) === closing)!, true)}>
                Close Account
              </Button>
            </div>
            {closed.length ? (
              <ol className="list">
                {closed.map((account) => (
                  <li key={account.id} className="list-row">
                    <span className="list-row__main">
                      <Link to={`/ledger/customers/${account.id}`} className="list-row__title">
                        {account.name}
                      </Link>
                      <span className="list-row__meta">
                        <Badge tone="neutral">Closed</Badge> {account.lastEntry ? `Last entry ${dayLabel(account.lastEntry)}` : ''}
                      </span>
                    </span>
                    <Button size="sm" icon={LockOpenIcon} disabled={busy} onClick={() => void setClosed(account, false)}>
                      Reopen
                    </Button>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="muted">No closed accounts.</p>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Export" description="For your accountant or a backup: every account’s balance and ageing, and every entry of this financial year." />
          <div className="row-wrap" style={{ padding: 'var(--space-4)', gap: 'var(--space-3)' }}>
            <Button icon={DownloadSimpleIcon} disabled={!customers.data} onClick={() => exportAccounts(customers.data ?? [], 'customer')}>
              Customer Balances
            </Button>
            <Button icon={DownloadSimpleIcon} disabled={!suppliers.data} onClick={() => exportAccounts(suppliers.data ?? [], 'supplier')}>
              Supplier Balances
            </Button>
            <Button icon={DownloadSimpleIcon} onClick={() => void exportDayBook()}>
              All Entries {fy.label}
            </Button>
          </div>
        </Card>

        <Card>
          <CardHeader title="Audit" description="Every payment, adjustment, cancellation and setting changed in the Ledger is recorded with who and when; nothing in it can be deleted." action={<Link to="/ledger/reports?view=audit">Open the audit trail</Link>} />
        </Card>
      </div>
      <OpeningDrawer
        open={opening}
        customers={(customers.data ?? []).filter((account) => !account.closed)}
        onClose={() => setOpening(false)}
        onSaved={(message) => {
          setOpening(false);
          toast({ message });
          openings.reload();
          customers.reload();
        }}
      />
    </>
  );
}

function StatementSettings({ value, onSaved }: { value: LedgerSettings; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState(value);
  const [busy, setBusy] = useState(false);
  const dirty = form.ledgerStatementNote !== value.ledgerStatementNote || form.ledgerDefaultPeriod !== value.ledgerDefaultPeriod;
  const save = async () => {
    setBusy(true);
    try {
      await api('/ledger/settings', 'PUT', { ledgerStatementNote: form.ledgerStatementNote.trim(), ledgerDefaultPeriod: form.ledgerDefaultPeriod });
      toast({ message: 'Ledger settings saved.' });
      onSaved();
    } catch (problem) {
      toast({ tone: 'error', message: problem instanceof Error ? problem.message : 'Couldn’t save them.' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader title="Statements" description="The period a statement opens on, and a line printed at the foot of every statement (e.g. bank details or payment terms)." />
      <div className="stack" style={{ padding: 'var(--space-4)' }}>
        <SelectField
          label="Statements open on"
          value={form.ledgerDefaultPeriod}
          onChange={(event) => setForm({ ...form, ledgerDefaultPeriod: event.target.value as LedgerSettings['ledgerDefaultPeriod'] })}
          options={[
            { value: 'fy', label: 'This financial year' },
            { value: 'quarter', label: 'This quarter' },
            { value: 'month', label: 'This month' },
            { value: 'all', label: 'From the beginning' },
          ]}
        />
        <TextAreaField label="Note on statements" value={form.ledgerStatementNote} onChange={(event) => setForm({ ...form, ledgerStatementNote: event.target.value })} maxLength={500} hint="Optional." />
        <div className="row">
          <Button variant="primary" loading={busy} disabled={!dirty} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </div>
    </Card>
  );
}

function OpeningDrawer({ open, customers, onClose, onSaved }: { open: boolean; customers: LedgerAccount[]; onClose: () => void; onSaved: (message: string) => void }) {
  const blank = () => ({ key: formKey(), customer: '', side: 'debit' as 'debit' | 'credit', amount: '', date: financialYear(localDay()).from, note: 'Balance brought forward' });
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
  const save = async () => {
    if (!form.customer) return setFailure(new ApiError('Choose the customer.', 'customer'));
    if (!(amount > 0)) return setFailure(new ApiError('Enter an amount above ₹0.', 'amount'));
    setBusy(true);
    setFailure(null);
    try {
      const answer = await api<{ id: string }>('/ledger/adjustments', 'POST', { key: form.key, party: 'customer', partyId: Number(form.customer), kind: 'opening', side: form.side, amount, date: form.date, note: form.note.trim() || 'Opening balance' });
      onSaved(`Opening balance OB-${answer.id} saved.`);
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
      title="Opening balance"
      description="What the customer owed (or had paid ahead) before these books. It shows first on their statement and counts in their balance and credit limit."
      dirty={Boolean(form.customer || form.amount)}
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
        <SelectField
          label="Customer"
          value={form.customer}
          onChange={(event) => setForm({ ...form, customer: event.target.value })}
          options={[{ value: '', label: 'Choose a customer' }, ...[...customers].sort((a, b) => a.name.localeCompare(b.name)).map((account) => ({ value: String(account.id), label: `${account.name}${account.phone ? ` · ${account.phone}` : ''}` }))]}
          error={fieldError('customer')}
        />
        <SelectField
          label="Side"
          value={form.side}
          onChange={(event) => setForm({ ...form, side: event.target.value as 'debit' | 'credit' })}
          options={[
            { value: 'debit', label: 'Debit: the customer owed the shop' },
            { value: 'credit', label: 'Credit: the customer had paid ahead' },
          ]}
        />
        <TextField label="Amount" prefix="₹" inputMode="decimal" required value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} error={fieldError('amount')} />
        <TextField label="As of" type="date" max={localDay()} value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} error={fieldError('date')} />
        <TextField label="Note" value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} maxLength={300} error={fieldError('note')} />
        {failure && !['customer', 'amount', 'date', 'note'].includes(failure.field ?? '') && (
          <p className="notice notice--warning" role="alert" style={{ margin: 0 }}>
            <WarningCircleIcon size={16} weight="bold" aria-hidden />
            <span>{failure.message}</span>
          </p>
        )}
      </div>
    </Drawer>
  );
}
