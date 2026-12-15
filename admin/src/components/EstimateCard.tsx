import { CheckCircleIcon, NotePencilIcon } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { Badge } from '@/components/Badge';
import { Button } from '@/components/Button';
import { Card, CardHeader } from '@/components/Card';
import { useToast } from '@/components/useToast';
import { QUOTATION_STATUS } from '@/data/billing';
import { dayLabel } from '@/data/payments';
import { formatMoney } from '@/data/purchases';
import { readSession } from '@/data/session';
import type { Order, Quotation } from '@/data/types';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';

const STAGE: Record<Quotation['status'], string> = { draft: 'Draft', sent: 'Sent to customer', accepted: 'Approved', converted: 'Became the invoice', expired: 'Expired', cancelled: 'Cancelled' };

/**
 * An order's estimate (EST series): the priced offer before its tax invoice. Staff make it from the order, set discounts
 * and delivery charges, send it to the customer's app and approve it; delivery then turns it into the order's tax invoice.
 * Owners and Sales make them; the Accountant sees them.
 */
export function EstimateCard({ order }: { order: Order }) {
  const navigate = useNavigate();
  const toast = useToast();
  const role = readSession()?.role;
  const maker = role === 'owner' || role === 'sales';
  const [estimates, setEstimates] = useState<Quotation[] | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let active = true;
    api<Quotation[]>(`/billing/quotations?orderId=${encodeURIComponent(order.id)}`).then(
      (loaded) => active && setEstimates(loaded.filter((quote) => quote.kind === 'estimate')),
      () => active && setEstimates([]),
    );
    return () => {
      active = false;
    };
  }, [order.id, order.status]);

  const current = estimates?.find((quote) => !['cancelled', 'expired'].includes(quote.status));
  const past = estimates?.filter((quote) => quote !== current) ?? [];
  const pricing = ['placed', 'confirmed', 'packed', 'dispatched'].includes(order.status);

  const make = async () => {
    setCreating(true);
    try {
      const answer = await api<{ quotations: Quotation[] }>('/billing/estimates', 'POST', { orderId: Number(order.id) });
      toast({ message: `Estimate ${answer.quotations[0]!.number} made from the order. Set discounts and charges, then send it.` });
      navigate(`/billing/quotations/${answer.quotations[0]!.id}/edit`);
    } catch (problem) {
      toast({ tone: 'error', message: problem instanceof Error ? problem.message : 'Couldn’t make the estimate.' });
      setCreating(false);
    }
  };

  return (
    <Card aria-labelledby="estimate-title" className="no-print">
      <CardHeader id="estimate-title" title="Estimate" action={current && <Badge tone={QUOTATION_STATUS[current.status].tone}>{STAGE[current.status]}</Badge>} />
      <div className="card__body stack">
        {estimates === null ? (
          <p className="muted">Loading…</p>
        ) : current ? (
          <>
            <Link to={`/billing/quotations/${current.id}`} className="row" style={{ gap: 8 }}>
              <NotePencilIcon size={18} aria-hidden />
              <span>
                <strong className="num">{current.number}</strong>
                <span className="cell-sub" style={{ display: 'block' }}>
                  {dayLabel(current.quoteDate)} · {formatMoney(current.total)} · updated {formatDateTime(current.updatedAt)}
                </span>
              </span>
            </Link>
            <p className="cell-sub" style={{ margin: 0 }}>
              {current.status === 'draft' && 'Not sent yet. Send it so the customer sees it in the app, then approve it.'}
              {current.status === 'sent' && 'In the customer’s app. Approve it once they agree: delivery then bills at its prices.'}
              {current.status === 'accepted' && (
                <span className="row" style={{ gap: 6 }}>
                  <CheckCircleIcon size={16} aria-hidden /> On delivery it becomes the order’s tax invoice, for the quantities delivered.
                </span>
              )}
              {current.status === 'converted' && (
                <>
                  It became {current.invoiceNumber ? `tax invoice ${current.invoiceNumber}` : 'the order’s draft invoice'}
                  {current.invoiceStatus === 'cancelled' ? ', since cancelled: invoicing the order again starts from it.' : '.'}
                </>
              )}
            </p>
          </>
        ) : pricing ? (
          <>
            <p className="muted" style={{ margin: 0 }}>
              No estimate. Make one to price the order before it goes (discounts, delivery charges), send it to the customer’s app and approve it. It is not a tax invoice.
            </p>
            {maker && (
              <Button icon={NotePencilIcon} loading={creating} onClick={make}>
                Make Estimate
              </Button>
            )}
          </>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            {order.status === 'delivered' ? 'Delivered: the tax invoice is the bill now.' : order.status === 'requested' ? 'Can be estimated once the customer confirms the order.' : 'Not estimated: the order isn’t going ahead.'}
          </p>
        )}
        {past.length > 0 && (
          <p className="cell-sub" style={{ margin: 0 }}>
            Earlier: {past.map((quote) => `${quote.number} (${STAGE[quote.status].toLowerCase()})`).join(', ')}
          </p>
        )}
      </div>
    </Card>
  );
}
