import { ArrowRightIcon, ChatCircleTextIcon, CheckIcon, FilePdfIcon, NotePencilIcon, PaperPlaneTiltIcon, PencilSimpleIcon, PrinterIcon, XCircleIcon } from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';

import { Badge } from '@/components/Badge';
import { BillDocument } from '@/components/BillDocument';
import { FormatPicker } from '@/components/FormatPicker';
import { Button, ButtonLink } from '@/components/Button';
import { Card } from '@/components/Card';
import { ConfirmDialog } from '@/components/Dialog';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { useToast } from '@/components/useToast';
import { QUOTATION_STATUS, pageRule, quotationState } from '@/data/billing';
import { pickFormat } from '@/data/formats';
import { invoiceDay } from '@/data/gst';
import { whatsappLink } from '@/data/orders';
import { localDay } from '@/data/payments';
import { formatMoney } from '@/data/purchases';
import { readSession } from '@/data/session';
import type { Quotation, SalesInvoice } from '@/data/types';
import { useData } from '@/data/useData';
import { useBilling } from '@/hooks/useBilling';
import { useFormats } from '@/hooks/useFormats';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';

/** A quotation in the bill's shape, so it prints in the same templates. */
const asInvoice = (quote: Quotation): SalesInvoice => ({
  id: quote.id,
  number: quote.number,
  invoiceDate: quote.quoteDate,
  status: 'draft',
  customerId: quote.customerId,
  customerName: quote.customerName,
  customerPhone: quote.customerPhone,
  customerGstin: quote.customerGstin,
  billingAddress: quote.billingAddress,
  placeOfSupply: quote.placeOfSupply,
  posCode: quote.posCode,
  interstate: quote.interstate,
  pricesIncludeGst: quote.pricesIncludeGst,
  billDiscount: quote.billDiscount,
  billDiscountPct: quote.billDiscountPct,
  taxable: quote.taxable,
  cgst: quote.cgst,
  sgst: quote.sgst,
  igst: quote.igst,
  roundOff: quote.roundOff,
  total: quote.total,
  notes: quote.notes,
  items: quote.items,
  details: quote.details,
  orderId: quote.orderId,
  orderNumber: quote.orderNumber,
  createdBy: quote.createdBy,
  createdAt: quote.createdAt,
});

export default function QuotationPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { db } = useData();
  const role = readSession()?.role;
  const maker = role === 'owner' || role === 'sales';
  const { setup } = useBilling({ invoices: false });
  const [quote, setQuote] = useState<Quotation | null | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'convert' | 'cancelled' | null>(null);
  const { formats } = useFormats();
  const [view, setView] = useState<string | null>(null);

  const load = useCallback(() => {
    let active = true;
    api<Quotation[]>('/billing/quotations').then(
      (all) => active && setQuote(all.find((one) => one.id === id) ?? null),
      () => active && setQuote(null),
    );
    return () => {
      active = false;
    };
  }, [id]);
  useEffect(load, [load]);
  useEffect(() => {
    if (!quote) return;
    const before = document.title;
    document.title = quote.number;
    return () => {
      document.title = before;
    };
  }, [quote]);

  if (!quote || !setup)
    return (
      <>
        <PageHeader title="Quotation" crumbs={[{ label: 'Quotations & Estimates', to: '/billing/quotations' }]} />
        <Card>
          <EmptyState icon={NotePencilIcon} title={quote === null ? 'This quotation doesn’t exist' : 'Loading…'} />
        </Card>
      </>
    );

  const state = quotationState(quote, localDay());
  const settings = setup.settings;
  // An order's estimate becomes that order's tax invoice once approved; a quotation becomes a counter bill.
  const estimate = quote.kind === 'estimate';
  const noun = estimate ? 'Estimate' : 'Quotation';
  const saved = pickFormat(formats, 'estimate', quote.templateId, null);
  const format = (formats ?? []).find((one) => one.id === view && one.document === 'estimate') ?? saved;
  const paper = format?.paperSize ?? settings.paperSize;
  const title = estimate ? format?.heading || 'ESTIMATE' : 'QUOTATION';
  const editable = ['draft', 'sent'].includes(quote.status);
  const convertible = estimate ? quote.status === 'accepted' && ['confirmed', 'packed', 'dispatched', 'delivered'].includes(quote.orderStatus ?? '') : !quote.invoiceId && ['draft', 'sent', 'accepted', 'expired'].includes(quote.status);
  const statusLabel = estimate && state === 'accepted' ? 'Approved' : QUOTATION_STATUS[state].label;
  const saveFormat = async (templateId: string) => {
    setBusy('format');
    try {
      const answer = await api<{ quotations: Quotation[] }>(`/billing/quotations/${quote.id}/format`, 'POST', { templateId: Number(templateId) });
      setQuote(answer.quotations[0]!);
      setView(null);
      toast({ message: `${quote.number} now prints in that format.` });
    } catch (problem) {
      toast({ tone: 'error', message: problem instanceof Error ? problem.message : 'Couldn’t change the format.' });
    } finally {
      setBusy(null);
    }
  };

  const mark = async (to: 'sent' | 'accepted' | 'cancelled') => {
    setBusy(to);
    setConfirm(null);
    try {
      const answer = await api<{ quotations: Quotation[] }>(`/billing/quotations/${quote.id}/status`, 'POST', { to, version: quote.version });
      setQuote(answer.quotations[0]!);
      toast({
        message:
          estimate && to === 'sent'
            ? `${quote.number} sent: the customer sees it on their order in the app.`
            : estimate && to === 'accepted'
              ? `${quote.number} approved. On delivery it becomes the order’s tax invoice.`
              : `${quote.number} marked ${QUOTATION_STATUS[to].label.toLowerCase()}.`,
      });
    } catch (problem) {
      toast({ tone: 'error', message: problem instanceof Error ? problem.message : 'Something went wrong.' });
    } finally {
      setBusy(null);
    }
  };
  const convert = async () => {
    setBusy('convert');
    setConfirm(null);
    try {
      const answer = await api<{ invoices: SalesInvoice[] }>(`/billing/quotations/${quote.id}/convert`, 'POST', { version: quote.version });
      const made = answer.invoices[0]!;
      if (estimate) {
        await api('/activity', 'POST', { area: 'orders', summary: `Made the tax invoice draft for order ${quote.orderNumber} from estimate ${quote.number}`, to: `/gst/invoices/${made.id}` }).catch(() => null);
        toast({ message: 'The invoice draft is ready, from the estimate: check it, then post it (delivery posts it by itself).' });
        navigate(`/gst/invoices/${made.id}`);
        return;
      }
      await api('/activity', 'POST', { area: 'orders', summary: `Made a bill from quotation ${quote.number} for ${quote.customerName}`, to: `/billing/${made.id}` }).catch(() => null);
      toast({ message: 'A draft bill is ready: check it and finalize.' });
      navigate(`/billing/${made.id}/edit`);
    } catch (problem) {
      toast({ tone: 'error', message: problem instanceof Error ? problem.message : 'Couldn’t convert it.' });
      setBusy(null);
    }
  };
  const share = () => {
    const text = [
      `Dear ${quote.customerName},`,
      `${noun} ${quote.number}${estimate ? ` for order ${quote.orderNumber}` : ''} dated ${invoiceDay(quote.quoteDate)}: ${formatMoney(quote.total)} for ${quote.items.filter((item) => item.lineType !== 'charge').length} items.`,
      estimate ? 'It is on your order in the Vimalnath app.' : '',
      quote.validUntil ? `Valid until ${invoiceDay(quote.validUntil)}.` : '',
      settings.tradeName || settings.legalName,
    ].filter(Boolean);
    window.open(`${quote.customerPhone ? whatsappLink(quote.customerPhone) : 'https://wa.me/'}?text=${encodeURIComponent(text.join('\n'))}`, '_blank', 'noopener');
    if (quote.status === 'draft' && maker) void mark('sent');
  };

  return (
    <>
      <style>{pageRule(paper)}</style>
      <PageHeader
        title={`${noun} ${quote.number}`}
        crumbs={[{ label: 'Quotations & Estimates', to: '/billing/quotations' }]}
        description={
          <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <Badge tone={QUOTATION_STATUS[state].tone}>{statusLabel}</Badge>
            <span>
              {quote.customerName} · {formatMoney(quote.total)} · made by {quote.createdBy} {formatDateTime(quote.createdAt)}
              {estimate && quote.orderId && (
                <>
                  {' · for order '}
                  <Link to={`/orders/${quote.orderId}`}>{quote.orderNumber}</Link>
                </>
              )}
              {quote.invoiceId && (
                <>
                  {estimate ? ' · tax invoice ' : ' · bill '}
                  <Link to={estimate ? `/gst/invoices/${quote.invoiceId}` : `/billing/${quote.invoiceId}`}>{quote.invoiceNumber ?? 'draft'}</Link>
                  {quote.invoiceStatus === 'cancelled' && ' (cancelled)'}
                </>
              )}
            </span>
          </span>
        }
        actions={
          <span className="row no-print" style={{ gap: 'var(--space-2)', flexWrap: 'wrap' }}>
            {maker && convertible && (
              <Button variant="primary" icon={ArrowRightIcon} loading={busy === 'convert'} onClick={() => setConfirm('convert')}>
                {estimate ? 'Make Tax Invoice' : 'Convert to Invoice'}
              </Button>
            )}
            {maker && editable && (
              <ButtonLink to={`/billing/quotations/${quote.id}/edit`} icon={PencilSimpleIcon}>
                Edit
              </ButtonLink>
            )}
            {maker && quote.status === 'draft' && (
              <Button icon={PaperPlaneTiltIcon} loading={busy === 'sent'} onClick={() => mark('sent')}>
                {estimate ? 'Send to Customer' : 'Mark Sent'}
              </Button>
            )}
            {maker && ['draft', 'sent'].includes(quote.status) && (
              <Button icon={CheckIcon} loading={busy === 'accepted'} onClick={() => mark('accepted')}>
                {estimate ? 'Approve' : 'Mark Accepted'}
              </Button>
            )}
            <Button icon={PrinterIcon} onClick={() => window.print()}>
              Print
            </Button>
            <Button icon={FilePdfIcon} onClick={() => window.print()} title="Choose Save as PDF in the print window">
              PDF
            </Button>
            <Button icon={ChatCircleTextIcon} onClick={share}>
              WhatsApp
            </Button>
            {maker && ['draft', 'sent', 'accepted', 'expired'].includes(quote.status) && (
              <Button variant="danger-plain" icon={XCircleIcon} onClick={() => setConfirm('cancelled')}>
                Cancel
              </Button>
            )}
          </span>
        }
      />
      {estimate && quote.status === 'accepted' && !quote.invoiceId && (
        <p className="notice no-print" style={{ marginBottom: 'var(--space-4)' }}>
          <CheckIcon size={16} weight="bold" aria-hidden />
          <span>Approved. When order {quote.orderNumber} is delivered, this estimate becomes its tax invoice: its rates, discounts and charges, for the quantities delivered, with the next invoice number. The estimate itself stays as it is.</span>
        </p>
      )}
      <div className="no-print" style={{ marginBottom: 'var(--space-4)' }}>
        <FormatPicker formats={formats} document="estimate" saved={saved} value={view ?? saved?.id ?? ''} onChange={setView} saving={busy === 'format'} onSave={maker ? (id) => void saveFormat(id) : undefined} />
      </div>
      <BillDocument invoice={asInvoice(quote)} settings={settings} company={db.settings} format={format} quote={{ validUntil: quote.validUntil, title, label: `${noun} No.` }} />
      <ConfirmDialog
        open={confirm === 'convert'}
        title={estimate ? `Make the tax invoice for ${quote.orderNumber} now?` : `Make a bill from ${quote.number}?`}
        body={
          estimate
            ? `A draft tax invoice for the order with this estimate’s rates, discounts and charges, for the quantities on the order now. Delivery would do this by itself; make it now to check it before. The estimate stays as it is.`
            : `A draft bill dated today with the same customer and lines (${formatMoney(quote.total)}). Rates and discounts are checked again; nothing leaves stock until you finalize it.`
        }
        confirmLabel={estimate ? 'Make Tax Invoice' : 'Convert to Invoice'}
        onCancel={() => setConfirm(null)}
        onConfirm={convert}
      />
      <ConfirmDialog
        open={confirm === 'cancelled'}
        title={`Cancel ${quote.number}?`}
        body={estimate ? 'It stays in the list as cancelled. The order can then have a new estimate, or be invoiced at its own prices.' : 'It stays in the list as cancelled, and can’t be converted afterwards.'}
        confirmLabel={`Cancel ${noun}`}
        destructive
        onCancel={() => setConfirm(null)}
        onConfirm={() => mark('cancelled')}
      />
    </>
  );
}
