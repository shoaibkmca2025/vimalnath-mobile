import { BooksIcon, DownloadSimpleIcon, StorefrontIcon, UsersThreeIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';

import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { DataTable, type Column } from '@/components/DataTable';
import { EmptyState } from '@/components/EmptyState';
import { SearchInput, Segmented, Switch } from '@/components/Field';
import { PageHeader } from '@/components/PageHeader';
import { AGEING_BUCKETS, balanceText, type LedgerAccount, type LedgerParty } from '@/data/ledger';
import { dayLabel } from '@/data/payments';
import { formatMoney } from '@/data/purchases';
import { useLedger } from '@/hooks/useLedger';
import { downloadCsv } from '@/lib/csv';

type Show = 'all' | 'owing' | 'overdue' | 'advance' | 'settled';
const SHOWS: Show[] = ['all', 'owing', 'overdue', 'advance', 'settled'];

/** /ledger/customers and /ledger/suppliers: every account with its balance and how late it is. */
export default function LedgerAccountsPage() {
  const party: LedgerParty = useParams().party === 'suppliers' ? 'supplier' : 'customer';
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const show = (SHOWS as string[]).includes(params.get('show') ?? '') ? (params.get('show') as Show) : 'all';
  const [query, setQuery] = useState('');
  const [closed, setClosed] = useState(false);
  const { data, error } = useLedger<LedgerAccount[]>(`/accounts?party=${party}${closed ? '&closed=1' : ''}`);
  const base = party === 'customer' ? '/ledger/customers' : '/ledger/suppliers';
  const noun = party === 'customer' ? 'customer' : 'supplier';

  const accounts = (data ?? []).filter((account) => account.party === party);
  const matches: Record<Show, (account: LedgerAccount) => boolean> = {
    all: () => true,
    owing: (account) => account.balance > 0,
    overdue: (account) => account.ageing.overdue > 0,
    advance: (account) => account.balance < 0,
    settled: (account) => account.balance === 0,
  };
  const needle = query.trim().toLowerCase();
  const digits = needle.replace(/\D/g, '');
  const rows = accounts.filter(
    (account) =>
      matches[show](account) &&
      (!needle || [account.name, account.gstin, account.address].some((text) => text.toLowerCase().includes(needle)) || (digits.length >= 4 && account.phone.replace(/\D/g, '').includes(digits))),
  );

  const columns: Column<LedgerAccount>[] = [
    {
      key: 'name',
      header: party === 'customer' ? 'Customer' : 'Supplier',
      sortValue: (account) => account.name,
      cell: (account) => (
        <>
          <Link to={`${base}/${account.id}`} className="cell-title">
            {account.name}
          </Link>
          <div className="cell-sub">
            {[account.phone, account.gstin].filter(Boolean).join(' · ') || 'No contact details'}
            {account.closed && ' · '}
            {account.closed && <Badge tone="neutral">{party === 'customer' ? 'Closed' : 'Archived'}</Badge>}
          </div>
        </>
      ),
    },
    { key: 'debit', header: 'Debit', align: 'num', sortValue: (account) => account.debit, cell: (account) => formatMoney(account.debit) },
    { key: 'credit', header: 'Credit', align: 'num', sortValue: (account) => account.credit, cell: (account) => formatMoney(account.credit) },
    {
      key: 'balance',
      header: 'Balance',
      align: 'num',
      sortValue: (account) => account.balance,
      cell: (account) => (account.balance < 0 ? <Badge tone="info">Advance {formatMoney(-account.balance)}</Badge> : <span style={{ fontWeight: 600 }}>{balanceText(party, account.balance)}</span>),
    },
    {
      key: 'overdue',
      header: 'Overdue',
      align: 'num',
      sortValue: (account) => account.ageing.overdue,
      cell: (account) =>
        account.ageing.overdue ? (
          <>
            <span className="money-late">{formatMoney(account.ageing.overdue)}</span>
            {account.ageing.d90 > 0 && <div className="cell-sub">{formatMoney(account.ageing.d90)} over 90 days</div>}
          </>
        ) : (
          <span className="muted">—</span>
        ),
    },
    { key: 'last', header: 'Last entry', sortValue: (account) => account.lastEntry ?? '', cell: (account) => (account.lastEntry ? <span className="num">{dayLabel(account.lastEntry)}</span> : <span className="muted">None</span>) },
  ];

  const owing = accounts.filter((account) => account.balance > 0).reduce((total, account) => total + account.balance, 0);
  return (
    <>
      <PageHeader
        title={party === 'customer' ? 'Customer Ledger' : 'Supplier Ledger'}
        description={
          party === 'customer'
            ? 'What each customer has been billed, has paid and still owes. Open one for the full statement.'
            : 'What the shop has bought from each supplier, has paid and still owes. Open one for the full statement.'
        }
        crumbs={[{ label: 'Ledger', to: '/ledger' }]}
        actions={
          <Button
            icon={DownloadSimpleIcon}
            disabled={!rows.length}
            onClick={() =>
              downloadCsv(
                `vimalnath-${noun}-ledger`,
                [party === 'customer' ? 'Customer' : 'Supplier', 'Phone', 'GSTIN', 'Address', 'Debit', 'Credit', 'Balance', ...AGEING_BUCKETS.map((bucket) => bucket.label), 'Overdue', 'Advance', 'Last entry'],
                rows.map((account) => [
                  account.name,
                  account.phone,
                  account.gstin,
                  account.address,
                  account.debit,
                  account.credit,
                  balanceText(party, account.balance),
                  ...AGEING_BUCKETS.map((bucket) => account.ageing[bucket.key]),
                  account.ageing.overdue,
                  account.ageing.advance,
                  account.lastEntry,
                ]),
              )
            }
          >
            Export CSV
          </Button>
        }
      />
      {data ? (
        <div className="stack-lg">
          <p className="muted">
            {party === 'customer' ? `${formatMoney(owing)} to receive` : `${formatMoney(owing)} to pay`} across {accounts.filter((account) => account.balance > 0).length} of {accounts.length} accounts.
          </p>
          <div>
            <div className="toolbar">
              <Segmented<Show>
                label="Show"
                value={show}
                onChange={(next) => setParams(next === 'all' ? {} : { show: next }, { replace: true })}
                options={[
                  { value: 'all', label: 'All', count: accounts.length },
                  { value: 'owing', label: party === 'customer' ? 'Owing' : 'To pay', count: accounts.filter(matches.owing).length },
                  { value: 'overdue', label: 'Overdue', count: accounts.filter(matches.overdue).length },
                  { value: 'advance', label: 'Advance', count: accounts.filter(matches.advance).length },
                  { value: 'settled', label: 'Settled', count: accounts.filter(matches.settled).length },
                ]}
              />
              <SearchInput label={`Search ${noun}s`} placeholder="Name, phone, GSTIN or address" value={query} onChange={setQuery} />
              <Switch label={party === 'customer' ? 'Show closed accounts' : 'Show archived suppliers'} checked={closed} onChange={setClosed} />
            </div>
            <Card className="table-card">
              <DataTable
                caption={party === 'customer' ? 'Customer accounts' : 'Supplier accounts'}
                rows={rows}
                columns={columns}
                getRowId={(account) => String(account.id)}
                onRowClick={(account) => navigate(`${base}/${account.id}`)}
                resetKey={`${show}|${query}|${closed}`}
                initialSort={{ key: 'balance', direction: 'desc' }}
                empty={
                  <EmptyState icon={party === 'customer' ? UsersThreeIcon : StorefrontIcon} title={needle ? `No ${noun}s match` : `No ${noun} accounts here`}>
                    {needle ? 'Try another name, phone number or GSTIN.' : null}
                  </EmptyState>
                }
              />
            </Card>
          </div>
        </div>
      ) : (
        <Card>
          <EmptyState icon={BooksIcon} title={error ? 'Couldn’t load the accounts' : 'Loading…'}>
            {error}
          </EmptyState>
        </Card>
      )}
    </>
  );
}
