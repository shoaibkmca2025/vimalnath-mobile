import { BooksIcon, DownloadSimpleIcon, PrinterIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';

import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card, CardHeader } from '@/components/Card';
import { DataTable, type Column } from '@/components/DataTable';
import { EmptyState } from '@/components/EmptyState';
import { SearchInput, Segmented } from '@/components/Field';
import { GstRange } from '@/components/GstRange';
import { PageHeader } from '@/components/PageHeader';
import { initialRange, resolveRange, type Range } from '@/data/gst';
import { AGEING_BUCKETS, LEDGER_METHODS, TYPE_LABEL, balanceText, type AuditEntry, type JournalEntry, type LedgerAccount, type PaymentTotal, type PaymentsReport } from '@/data/ledger';
import { dayLabel } from '@/data/payments';
import { formatMoney } from '@/data/purchases';
import { useLedger } from '@/hooks/useLedger';
import { downloadCsv } from '@/lib/csv';
import { formatDateTime } from '@/lib/format';

type View = 'daybook' | 'payments' | 'outstanding' | 'audit';
const VIEWS: { value: View; label: string; dated: boolean }[] = [
  { value: 'daybook', label: 'Day Book', dated: true },
  { value: 'payments', label: 'Payments', dated: true },
  { value: 'outstanding', label: 'Outstanding & Ageing', dated: false },
  { value: 'audit', label: 'Audit Trail', dated: false },
];

/** /ledger/reports: the day book, payments received and made, outstanding with ageing, and who changed what. */
export default function LedgerReportsPage() {
  const [params, setParams] = useSearchParams();
  const view = (VIEWS.find((item) => item.value === params.get('view'))?.value ?? 'daybook') as View;
  const [range, setRange] = useState(() => initialRange('month'));
  const period = resolveRange(range);
  const dated = VIEWS.find((item) => item.value === view)!.dated;
  return (
    <>
      <PageHeader
        title="Ledger Reports"
        description="Every entry by day, money received and paid, who owes what and how late, and the record of changes."
        crumbs={[{ label: 'Ledger', to: '/ledger' }]}
        actions={
          <Button icon={PrinterIcon} onClick={() => window.print()}>
            Print / PDF
          </Button>
        }
      />
      <div className="stack-lg">
        <div className="no-print row-wrap" style={{ alignItems: 'flex-end', gap: 'var(--space-3)' }}>
          <Segmented<View> label="Report" value={view} onChange={(next) => setParams({ view: next }, { replace: true })} options={VIEWS.map(({ value, label }) => ({ value, label }))} />
          {dated && <GstRange value={range} onChange={setRange} />}
        </div>
        <p className="print-only-block muted">
          {VIEWS.find((item) => item.value === view)!.label} · {dated ? `${dayLabel(period.from)} to ${dayLabel(period.to)}` : `as of ${dayLabel(period.to)}`}
        </p>
        {view === 'daybook' && <DayBook period={period} />}
        {view === 'payments' && <Payments period={period} />}
        {view === 'outstanding' && <Outstanding />}
        {view === 'audit' && <Audit />}
      </div>
    </>
  );
}

function Waiting({ error }: { error?: string }) {
  return (
    <Card>
      <EmptyState icon={BooksIcon} title={error ? 'Couldn’t load the report' : 'Loading…'}>
        {error}
      </EmptyState>
    </Card>
  );
}

const partyLink = (entry: { party: 'customer' | 'supplier'; partyId: number }) => `/ledger/${entry.party}s/${entry.partyId}`;

function DayBook({ period }: { period: Range }) {
  const { data, error } = useLedger<{ entries: JournalEntry[] }>(`/reports/journal?from=${period.from}&to=${period.to}`);
  const [query, setQuery] = useState('');
  if (!data) return <Waiting error={error} />;
  const needle = query.trim().toLowerCase();
  const rows = data.entries.filter((entry) => !needle || `${entry.name} ${entry.voucher} ${entry.particulars}`.toLowerCase().includes(needle));
  const sum = (key: 'debit' | 'credit', party: 'customer' | 'supplier') => rows.filter((entry) => entry.party === party).reduce((total, entry) => total + entry[key], 0);
  const columns: Column<JournalEntry>[] = [
    { key: 'date', header: 'Date', sortValue: (entry) => entry.date, cell: (entry) => <span className="num">{dayLabel(entry.date)}</span> },
    {
      key: 'name',
      header: 'Account',
      sortValue: (entry) => entry.name,
      cell: (entry) => (
        <>
          <Link to={partyLink(entry)} className="cell-title">
            {entry.name}
          </Link>
          <div className="cell-sub">{entry.party === 'customer' ? 'Customer' : 'Supplier'}</div>
        </>
      ),
    },
    { key: 'voucher', header: 'Voucher', sortValue: (entry) => entry.voucher, cell: (entry) => <span className="mono">{entry.link ? <Link to={entry.link}>{entry.voucher}</Link> : entry.voucher}</span> },
    { key: 'type', header: 'Type', cell: (entry) => TYPE_LABEL[entry.type] ?? entry.type },
    { key: 'particulars', header: 'Particulars', cell: (entry) => entry.particulars },
    { key: 'debit', header: 'Debit', align: 'num', sortValue: (entry) => entry.debit, cell: (entry) => (entry.debit ? formatMoney(entry.debit) : '') },
    { key: 'credit', header: 'Credit', align: 'num', sortValue: (entry) => entry.credit, cell: (entry) => (entry.credit ? formatMoney(entry.credit) : '') },
  ];
  return (
    <div className="stack-lg">
      <div className="stats">
        <SmallStat label="Customers: debits" value={formatMoney(sum('debit', 'customer'))} />
        <SmallStat label="Customers: credits" value={formatMoney(sum('credit', 'customer'))} />
        <SmallStat label="Suppliers: credits" value={formatMoney(sum('credit', 'supplier'))} />
        <SmallStat label="Suppliers: debits" value={formatMoney(sum('debit', 'supplier'))} />
      </div>
      <div>
        <div className="toolbar no-print">
          <SearchInput label="Search the day book" placeholder="Name, voucher or particulars" value={query} onChange={setQuery} />
          <Button
            icon={DownloadSimpleIcon}
            disabled={!rows.length}
            onClick={() =>
              downloadCsv(
                'vimalnath-day-book',
                ['Date', 'Account', 'Party', 'Voucher', 'Type', 'Particulars', 'Debit', 'Credit'],
                rows.map((entry) => [entry.date, entry.name, entry.party, entry.voucher, TYPE_LABEL[entry.type], entry.particulars, entry.debit || '', entry.credit || '']),
              )
            }
          >
            Export CSV
          </Button>
        </div>
        <Card className="table-card">
          <DataTable caption="Day book" rows={rows} columns={columns} getRowId={(entry) => entry.ref} pageSize={100} resetKey={`${period.from}|${period.to}|${query}`} empty={<EmptyState icon={BooksIcon} title="No entries in this period" />} />
        </Card>
      </div>
    </div>
  );
}

function SmallStat({ label, value, foot }: { label: string; value: string; foot?: string }) {
  return (
    <div className="stat">
      <p className="stat__label">{label}</p>
      <p className="stat__value num">{value}</p>
      {foot && <p className="stat__foot">{foot}</p>}
    </div>
  );
}

function Payments({ period }: { period: Range }) {
  const { data, error } = useLedger<PaymentsReport>(`/reports/payments?from=${period.from}&to=${period.to}`);
  const [group, setGroup] = useState<'byDay' | 'byMonth' | 'byMethod'>('byDay');
  if (!data) return <Waiting error={error} />;
  const label = (row: PaymentTotal) => (group === 'byDay' ? dayLabel(row.key) : group === 'byMonth' ? new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(new Date(`${row.key}-01T00:00:00`)) : (LEDGER_METHODS[row.key] ?? row.key));
  const columns: Column<PaymentsReport['entries'][number]>[] = [
    { key: 'date', header: 'Date', sortValue: (entry) => entry.date, cell: (entry) => <span className="num">{dayLabel(entry.date)}</span> },
    {
      key: 'name',
      header: 'Account',
      sortValue: (entry) => entry.name,
      cell: (entry) => (
        <>
          <Link to={`/ledger/${entry.way === 'received' ? 'customers' : 'suppliers'}/${entry.partyId}`} className="cell-title">
            {entry.name}
          </Link>
          <div className="cell-sub">{entry.way === 'received' ? 'Received from customer' : 'Paid to supplier'}</div>
        </>
      ),
    },
    {
      key: 'voucher',
      header: 'Voucher',
      cell: (entry) => (
        <>
          <span className="mono">{entry.voucher}</span>
          {entry.cancelled && (
            <>
              {' '}
              <Badge tone="danger">Cancelled</Badge>
            </>
          )}
        </>
      ),
    },
    { key: 'method', header: 'How', cell: (entry) => LEDGER_METHODS[entry.method] ?? entry.method },
    { key: 'against', header: 'Against', cell: (entry) => entry.against || '—' },
    { key: 'amount', header: 'Amount', align: 'num', sortValue: (entry) => entry.amount, cell: (entry) => <span className={entry.amount < 0 ? 'money-late' : undefined}>{formatMoney(entry.amount)}</span> },
  ];
  const groups = data[group];
  return (
    <div className="stack-lg">
      <div className="stats">
        <SmallStat label="Received" value={formatMoney(data.totals.received)} foot="From customers, net of cancellations" />
        <SmallStat label="Paid" value={formatMoney(data.totals.paid)} foot="To suppliers, net of cancellations" />
        <SmallStat label="Net" value={formatMoney(Math.round((data.totals.received - data.totals.paid) * 100) / 100)} />
      </div>
      <Card>
        <CardHeader
          title="Totals"
          action={
            <Segmented<'byDay' | 'byMonth' | 'byMethod'>
              label="Group by"
              value={group}
              onChange={setGroup}
              options={[
                { value: 'byDay', label: 'Day' },
                { value: 'byMonth', label: 'Month' },
                { value: 'byMethod', label: 'Way of paying' },
              ]}
            />
          }
        />
        <div className="table-scroll">
          <table className="table">
            <caption className="visually-hidden">Payment totals</caption>
            <thead>
              <tr>
                <th scope="col">{group === 'byDay' ? 'Day' : group === 'byMonth' ? 'Month' : 'Way of paying'}</th>
                <th scope="col" className="num">
                  Received
                </th>
                <th scope="col" className="num">
                  Paid
                </th>
              </tr>
            </thead>
            <tbody>
              {groups.map((row) => (
                <tr key={row.key}>
                  <td>{label(row)}</td>
                  <td className="num">{formatMoney(row.received)}</td>
                  <td className="num">{formatMoney(row.paid)}</td>
                </tr>
              ))}
              {!groups.length && (
                <tr>
                  <td colSpan={3} className="muted">
                    No payments in this period.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
      <div>
        <div className="toolbar no-print">
          <Button
            icon={DownloadSimpleIcon}
            disabled={!data.entries.length}
            onClick={() =>
              downloadCsv(
                'vimalnath-ledger-payments',
                ['Date', 'Received / paid', 'Account', 'Voucher', 'Cancelled', 'How', 'Against', 'Note', 'By', 'Amount'],
                data.entries.map((entry) => [entry.date, entry.way, entry.name, entry.voucher, entry.cancelled ? 'yes' : '', LEDGER_METHODS[entry.method] ?? entry.method, entry.against, entry.note, entry.by, entry.amount]),
              )
            }
          >
            Export CSV
          </Button>
        </div>
        <Card className="table-card">
          <DataTable caption="Payments" rows={data.entries} columns={columns} getRowId={(entry) => `${entry.voucher}-${entry.cancelled}`} pageSize={100} resetKey={`${period.from}|${period.to}`} empty={<EmptyState icon={BooksIcon} title="No payments in this period" />} />
        </Card>
      </div>
    </div>
  );
}

function Outstanding() {
  const customers = useLedger<LedgerAccount[]>('/accounts?party=customer');
  const suppliers = useLedger<LedgerAccount[]>('/accounts?party=supplier');
  if (!customers.data || !suppliers.data) return <Waiting error={customers.error ?? suppliers.error} />;
  return (
    <div className="stack-lg">
      <AgeingTable title="Customers: to receive" accounts={customers.data.filter((account) => account.balance > 0)} />
      <AgeingTable title="Suppliers: to pay" accounts={suppliers.data.filter((account) => account.balance > 0)} />
    </div>
  );
}

function AgeingTable({ title, accounts }: { title: string; accounts: LedgerAccount[] }) {
  const total = (key: keyof LedgerAccount['ageing'] | 'balance') => accounts.reduce((sum, account) => sum + (key === 'balance' ? account.balance : account.ageing[key]), 0);
  return (
    <Card>
      <CardHeader
        title={title}
        action={
          <Button
            size="sm"
            icon={DownloadSimpleIcon}
            disabled={!accounts.length}
            onClick={() =>
              downloadCsv(
                `vimalnath-${title.split(':')[0]!.toLowerCase()}-ageing`,
                ['Account', 'Phone', ...AGEING_BUCKETS.map((bucket) => bucket.label), 'Balance'],
                accounts.map((account) => [account.name, account.phone, ...AGEING_BUCKETS.map((bucket) => account.ageing[bucket.key]), account.balance]),
              )
            }
          >
            CSV
          </Button>
        }
      />
      <div className="table-scroll">
        <table className="table">
          <caption className="visually-hidden">{title}</caption>
          <thead>
            <tr>
              <th scope="col">Account</th>
              {AGEING_BUCKETS.map((bucket) => (
                <th key={bucket.key} scope="col" className="num">
                  {bucket.label}
                </th>
              ))}
              <th scope="col" className="num">
                Balance
              </th>
            </tr>
          </thead>
          <tbody>
            {[...accounts]
              .sort((a, b) => b.balance - a.balance)
              .map((account) => (
                <tr key={account.id}>
                  <td>
                    <Link to={`/ledger/${account.party}s/${account.id}`}>{account.name}</Link>
                  </td>
                  {AGEING_BUCKETS.map((bucket) => (
                    <td key={bucket.key} className="num">
                      <span className={bucket.key === 'd90' && account.ageing.d90 ? 'money-late' : undefined}>{account.ageing[bucket.key] ? formatMoney(account.ageing[bucket.key]) : '—'}</span>
                    </td>
                  ))}
                  <td className="num" style={{ fontWeight: 600 }}>
                    {balanceText(account.party, account.balance)}
                  </td>
                </tr>
              ))}
            {!accounts.length && (
              <tr>
                <td colSpan={AGEING_BUCKETS.length + 2} className="muted">
                  Nothing outstanding.
                </td>
              </tr>
            )}
          </tbody>
          {accounts.length > 0 && (
            <tfoot>
              <tr style={{ fontWeight: 600 }}>
                <td>Total</td>
                {AGEING_BUCKETS.map((bucket) => (
                  <td key={bucket.key} className="num">
                    {formatMoney(Math.round(total(bucket.key) * 100) / 100)}
                  </td>
                ))}
                <td className="num">{formatMoney(Math.round(total('balance') * 100) / 100)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </Card>
  );
}

function Audit() {
  const { data, error } = useLedger<AuditEntry[]>('/audit');
  const [query, setQuery] = useState('');
  if (!data) return <Waiting error={error} />;
  const needle = query.trim().toLowerCase();
  const rows = data.filter((entry) => !needle || `${entry.summary} ${entry.by}`.toLowerCase().includes(needle));
  const columns: Column<AuditEntry>[] = [
    { key: 'at', header: 'When', sortValue: (entry) => entry.at, cell: (entry) => <span className="num">{formatDateTime(entry.at)}</span> },
    { key: 'by', header: 'Who', sortValue: (entry) => entry.by, cell: (entry) => entry.by },
    { key: 'summary', header: 'What', cell: (entry) => (entry.to ? <Link to={entry.to}>{entry.summary}</Link> : entry.summary) },
  ];
  return (
    <div>
      <div className="toolbar no-print">
        <SearchInput label="Search the audit trail" placeholder="Voucher, name or staff" value={query} onChange={setQuery} />
        <Button icon={DownloadSimpleIcon} disabled={!rows.length} onClick={() => downloadCsv('vimalnath-ledger-audit', ['When', 'Who', 'What'], rows.map((entry) => [entry.at, entry.by, entry.summary]))}>
          Export CSV
        </Button>
      </div>
      <Card className="table-card">
        <DataTable caption="Audit trail" rows={rows} columns={columns} getRowId={(entry) => entry.id} initialSort={{ key: 'at', direction: 'desc' }} pageSize={100} resetKey={query} empty={<EmptyState icon={BooksIcon} title="Nothing recorded yet" />} />
      </Card>
    </div>
  );
}
