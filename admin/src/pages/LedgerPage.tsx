import { ArrowDownLeftIcon, ArrowUpRightIcon, BooksIcon, ClockIcon, HandCoinsIcon, StorefrontIcon, UsersThreeIcon, WalletIcon } from '@phosphor-icons/react';
import { Link } from 'react-router';

import { ButtonLink } from '@/components/Button';
import { Card, CardHeader } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Stat } from '@/components/Stat';
import { AGEING_BUCKETS, type Ageing, type LedgerSummary } from '@/data/ledger';
import { dayLabel } from '@/data/payments';
import { formatMoney } from '@/data/purchases';
import { useLedger } from '@/hooks/useLedger';
import { plural } from '@/lib/format';

/** /ledger: what customers owe the shop and what it owes suppliers, how late, and today's money. Owner and Accountant. */
export default function LedgerPage() {
  const { data, error } = useLedger<LedgerSummary>('/summary');
  return (
    <>
      <PageHeader
        title="Ledger"
        description="Every customer’s and supplier’s account, worked out from bills, payments, returns and credit notes as they are recorded."
        actions={
          <>
            <ButtonLink to="/ledger/customers" variant="primary" icon={UsersThreeIcon}>
              Customer Ledger
            </ButtonLink>
            <ButtonLink to="/ledger/suppliers" icon={StorefrontIcon}>
              Supplier Ledger
            </ButtonLink>
          </>
        }
      />
      {data ? (
        <div className="stack-lg">
          <div className="stats">
            <Stat
              label="To receive"
              icon={ArrowDownLeftIcon}
              value={formatMoney(data.receivable)}
              foot={`From ${plural(data.customersOwing, 'customer')}${data.customerAdvances ? ` · ${formatMoney(data.customerAdvances)} paid ahead` : ''}`}
              to="/ledger/customers?show=owing"
            />
            <Stat
              label="Overdue from customers"
              icon={ClockIcon}
              value={formatMoney(data.customerAgeing.overdue)}
              foot={data.customerAgeing.d90 ? <span className="money-late">{formatMoney(data.customerAgeing.d90)} over 90 days</span> : 'Nothing over 90 days'}
              to="/ledger/customers?show=overdue"
            />
            <Stat
              label="To pay"
              icon={ArrowUpRightIcon}
              value={formatMoney(data.payable)}
              foot={`To ${plural(data.suppliersOwed, 'supplier')}${data.supplierAdvances ? ` · ${formatMoney(data.supplierAdvances)} paid ahead` : ''}`}
              to="/ledger/suppliers?show=owing"
            />
            <Stat label="Received today" icon={HandCoinsIcon} value={formatMoney(data.receivedToday)} foot={`${formatMoney(data.receivedMonth)} this month · ${formatMoney(data.billedMonth)} billed`} to="/ledger/reports?view=payments" />
            <Stat label="Paid today" icon={WalletIcon} value={formatMoney(data.paidToday)} foot={`${formatMoney(data.paidMonth)} this month · ${formatMoney(data.purchasedMonth)} bought`} to="/ledger/reports?view=payments" />
          </div>

          <div className="grid-2">
            <AgeingCard title="Customers: how late" description="What customers owe, by days past each bill’s due date." ageing={data.customerAgeing} total={data.receivable} />
            <AgeingCard title="Suppliers: how late" description="What the shop owes, by days past each bill’s payment terms." ageing={data.supplierAgeing} total={data.payable} />
          </div>

          <div className="grid-2">
            <TopCard title="Largest customer balances" party="customers" rows={data.topDebtors} empty="No customer owes anything." />
            <TopCard title="Largest supplier balances" party="suppliers" rows={data.topCreditors} empty="The shop owes no supplier." />
          </div>
          <p className="muted" style={{ fontSize: 'var(--text-sm)' }}>
            As of {dayLabel(data.asOf)} · financial year {data.financialYear.label} ({dayLabel(data.financialYear.from)} to {dayLabel(data.financialYear.to)}). <Link to="/ledger/reports">Reports</Link> ·{' '}
            <Link to="/ledger/settings">Ledger settings</Link>
          </p>
        </div>
      ) : (
        <Card>
          <EmptyState icon={BooksIcon} title={error ? 'Couldn’t load the ledger' : 'Loading…'}>
            {error}
          </EmptyState>
        </Card>
      )}
    </>
  );
}

function AgeingCard({ title, description, ageing, total }: { title: string; description: string; ageing: Ageing; total: number }) {
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <table className="table">
        <caption className="visually-hidden">{title}</caption>
        <tbody>
          {AGEING_BUCKETS.map((bucket) => (
            <tr key={bucket.key}>
              <th scope="row" style={{ fontWeight: 400 }}>
                {bucket.label}
              </th>
              <td className="num" style={{ textAlign: 'right' }}>
                <span className={bucket.key === 'd90' && ageing.d90 > 0 ? 'money-late' : undefined}>{formatMoney(ageing[bucket.key])}</span>
              </td>
              <td style={{ width: '35%' }}>
                <div className="meter" aria-hidden>
                  <div className="meter__fill" style={{ width: `${total > 0 ? Math.min(100, (ageing[bucket.key] / total) * 100) : 0}%` }} />
                </div>
              </td>
            </tr>
          ))}
          <tr style={{ fontWeight: 600 }}>
            <th scope="row">Total</th>
            <td className="num" style={{ textAlign: 'right' }}>
              {formatMoney(total)}
            </td>
            <td />
          </tr>
        </tbody>
      </table>
    </Card>
  );
}

function TopCard({ title, party, rows, empty }: { title: string; party: 'customers' | 'suppliers'; rows: LedgerSummary['topDebtors']; empty: string }) {
  return (
    <Card>
      <CardHeader title={title} action={<Link to={`/ledger/${party}`}>See all</Link>} />
      {rows.length ? (
        <ol className="list">
          {rows.map((row) => (
            <li key={row.id} className="list-row">
              <span className="list-row__main">
                <Link to={`/ledger/${party}/${row.id}`} className="list-row__title">
                  {row.name}
                </Link>
                <span className="list-row__meta">{row.overdue ? <span className="money-late">{formatMoney(row.overdue)} overdue</span> : 'Nothing overdue'}</span>
              </span>
              <span className="num" style={{ fontWeight: 600 }}>
                {formatMoney(row.balance)}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted" style={{ padding: 'var(--space-4)' }}>
          {empty}
        </p>
      )}
    </Card>
  );
}
