import { useEffect, useRef, useState, type ReactNode } from 'react';

import { computeInvoice } from '@/data/gst';
import { localDay } from '@/data/payments';
import type { BillingSettings, SalesInvoice } from '@/data/types';

/** A sample bill to preview the design with, in the shop's own units and rates. */
export function sampleBill(settings: Pick<BillingSettings, 'invoicePrefix'>): SalesInvoice {
  const figures = computeInvoice(
    [
      { productId: '', option: '', description: 'SS Door Handle 8"', detail: 'Matt finish', sku: 'DH-08', hsn: '83024110', qty: 12, unit: 'pcs', rate: 450, discountPct: 10, discountAmount: 0, gstRate: 18, lineType: 'goods' as const, categoryLabel: 'Door Handles' },
      { productId: '', option: '', description: 'Aluminium Section 3"', detail: 'Powder coated', sku: 'AL-3', hsn: '76042910', qty: 36, unit: 'feet', rate: 85, discountPct: 0, discountAmount: 0, gstRate: 18, lineType: 'goods' as const },
      { productId: '', option: '', description: 'Transportation charges', detail: '', sku: '', hsn: '996511', qty: 1, unit: 'pcs', rate: 300, discountPct: 0, discountAmount: 0, gstRate: 18, lineType: 'charge' as const },
    ],
    false,
    { billDiscount: 200 },
  );
  return {
    id: 'sample',
    number: `${settings.invoicePrefix ? `${settings.invoicePrefix}-` : ''}26-27-412`,
    invoiceDate: localDay(),
    status: 'posted',
    source: 'counter',
    customerName: 'Sample Customer',
    customerPhone: '98220 00000',
    billingAddress: 'College Road, Nashik',
    placeOfSupply: 'Maharashtra',
    posCode: '27',
    interstate: false,
    billDiscount: figures.billDiscount,
    taxable: figures.taxable,
    cgst: figures.cgst,
    sgst: figures.sgst,
    igst: figures.igst,
    roundOff: figures.roundOff,
    total: figures.total,
    paid: 5000,
    previousBalance: 25543,
    // Some reference boxes filled and some not, so a format's "only those filled in" shows.
    details: {
      buyerContact: 'Sunil Kadam',
      shipName: 'Sample Customer (Site)',
      shipAddress: 'Plot 22, Gangapur Road, Nashik 422013',
      shipState: 'Maharashtra',
      reference: '0059 dt. 5-Nov-26',
      paymentTerms: 'Credit, 30 days',
      dispatchDocNo: '7',
      dispatchedThrough: 'Shop tempo',
      destination: 'Nashik',
    },
    items: figures.lines,
    createdBy: '',
    createdAt: new Date().toISOString(),
  };
}

/** The sample bill scaled down to the pane's width, as a page is in a print preview: the whole design at a glance. */
export function FitPreview({ width, children }: { width: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const pane = ref.current;
    if (!pane) return;
    const observer = new ResizeObserver(([entry]) => {
      const room = entry!.contentRect.width;
      setScale(Math.min(1, Math.max(0.3, room / width)));
    });
    observer.observe(pane);
    return () => observer.disconnect();
  }, [width]);
  return (
    <div ref={ref} className="settings-split__preview" aria-label="Preview">
      <div className="settings-split__page" style={{ width, zoom: scale }}>
        {children}
      </div>
    </div>
  );
}

