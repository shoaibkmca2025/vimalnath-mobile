import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { InsetGroup, ValueRow } from '@/components/InsetGroup';
import { formatINR } from '@/data/shop';
import { confirmOrderReceived, fetchShopDocument, type CentralOrder, type ShopDocument } from '@/lib/admin-sync';
import { savePdf, sharePdf } from '@/lib/pdf-export';
import { rememberPdf } from '@/lib/saved-pdfs';
import { useAppUI } from '@/providers/AppUIProvider';
import { colors, type } from '@/theme';

/** "5 Nov 2026" from YYYY-MM-DD, read as a calendar day wherever the phone is. */
const dayText = (day: string) => {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  return new Date(year, month - 1, date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};

type Busy = 'view' | 'save' | 'share' | 'received' | null;

/**
 * An order's bill in My Orders: its tax invoice once the shop issues it (fetched from the shop, so it is the very invoice
 * the shop keeps, never one worked out again on the phone), or the estimate the shop sent before it; what is paid, what is
 * left and when it falls due. View keeps a copy in Saved PDFs and opens it; Download saves it to the phone; Share sends
 * it (WhatsApp, mail…). Once delivered, the customer can confirm it arrived.
 */
export function OrderBill({ central }: { central: CentralOrder | undefined }) {
  const { showToast } = useAppUI();
  const [busy, setBusy] = useState<Busy>(null);
  const billing = central?.billing;
  if (!central || !billing) return null;

  const invoice = billing.invoice;
  const estimate = !invoice ? billing.estimate : undefined;
  const document = invoice ? { kind: 'invoice' as const, ...invoice } : estimate ? { kind: 'estimate' as const, ...estimate } : null;
  const delivered = central.status === 'Delivered';
  const remaining = Math.max(0, Math.round((billing.bill - billing.paid) * 100) / 100);
  const today = new Date().toLocaleDateString('en-CA');
  const overdue = Boolean(billing.due && remaining > 0 && today > billing.due);
  // Before delivery the bill is an estimate of what is owed; it is due once delivered.
  const payment = billing.bill <= 0 ? null : remaining === 0 ? 'Paid' : overdue ? 'Overdue' : billing.paid > 0 ? 'Partially paid' : delivered ? 'Unpaid' : 'Not due yet';

  const load = async (): Promise<ShopDocument> => fetchShopDocument(document!.kind, document!.id);
  const fail = (what: string, error: unknown) => showToast(`Couldn’t ${what}: ${error instanceof Error && error.message ? error.message : 'Unknown error'}`);

  const view = async () => {
    // The web opens the page in a new tab (opened now, while the tap still counts, so it isn't blocked as a pop-up).
    const tab = Platform.OS === 'web' ? globalThis.open?.('', '_blank') : null;
    setBusy('view');
    try {
      const page = await load();
      if (Platform.OS === 'web') {
        if (!tab) throw new Error('Allow pop-ups for this site to open it.');
        tab.document.open();
        tab.document.write(page.html);
        tab.document.close();
        return;
      }
      const id = await rememberPdf({ source: 'invoice', key: `${document!.kind}:${document!.id}`, title: `${page.title} ${page.number}`, detail: `Order ${central.number ?? ''} · ${formatINR(page.total)}`, fileName: page.fileName, html: page.html });
      router.push({ pathname: '/pdf/[id]', params: { id } });
    } catch (error) {
      tab?.close();
      fail(`open the ${document!.kind}`, error);
    } finally {
      setBusy(null);
    }
  };
  const save = async () => {
    setBusy('save');
    try {
      const page = await load();
      const outcome = await savePdf(page.html, page.fileName);
      if (outcome.saved) showToast(`Saved ${page.fileName} to ${outcome.location}.`);
    } catch (error) {
      fail('save the PDF', error);
    } finally {
      setBusy(null);
    }
  };
  const share = async () => {
    setBusy('share');
    try {
      const page = await load();
      await sharePdf(page.html, page.fileName, `Share ${page.title.toLowerCase()} ${page.number}`);
    } catch (error) {
      fail('share the PDF', error);
    } finally {
      setBusy(null);
    }
  };
  const received = async () => {
    setBusy('received');
    try {
      await confirmOrderReceived(central.id);
      showToast('Thank you. The shop knows it arrived.');
    } catch (error) {
      fail('tell the shop', error);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <InsetGroup
        header="Bill"
        footer={
          invoice
            ? 'The tax invoice the shop issued. Payments show here as the shop records them.'
            : estimate
              ? 'An estimate is not a tax invoice. The shop issues the tax invoice when the order is delivered.'
              : 'The shop issues the tax invoice when the order is delivered.'
        }
      >
        {invoice ? <ValueRow label="Tax Invoice" value={invoice.number} detail={dayText(invoice.date)} /> : null}
        {estimate ? <ValueRow label="Estimate" value={estimate.number} detail={`${estimate.status === 'accepted' ? 'Approved' : 'From the shop'} · ${dayText(estimate.date)}${estimate.validUntil ? ` · valid until ${dayText(estimate.validUntil)}` : ''}`} /> : null}
        <ValueRow label={invoice ? 'Invoice total' : estimate ? 'Estimate total' : 'Bill'} value={formatINR(invoice?.total ?? estimate?.total ?? billing.bill)} emphasized />
        {billing.paid > 0 ? <ValueRow label="Paid" value={formatINR(billing.paid)} /> : null}
        {delivered || billing.paid > 0 ? <ValueRow label="Balance" value={formatINR(remaining)} emphasized={remaining > 0} /> : null}
        {payment ? <ValueRow label="Payment" value={payment} /> : null}
        {billing.due && remaining > 0 ? <ValueRow label={overdue ? 'Was due' : 'Due'} value={dayText(billing.due)} /> : null}
        {billing.receivedConfirmedAt ? <ValueRow label="You confirmed receipt" value={dayText(billing.receivedConfirmedAt.slice(0, 10))} /> : null}
      </InsetGroup>
      {overdue ? <Text style={styles.late}>{formatINR(remaining)} is past its due day. Please pay the shop at the earliest.</Text> : null}

      {document || (delivered && !billing.receivedConfirmedAt) ? (
        <View style={styles.actions}>
          {document ? (
            <>
              <Button label={invoice ? 'View Invoice' : 'View Estimate'} icon="document-text-outline" loading={busy === 'view'} loadingLabel="Opening…" disabled={busy !== null} onPress={view} />
              <View style={styles.pair}>
                <Button label="Download PDF" icon="download-outline" variant="gray" loading={busy === 'save'} loadingLabel="Saving…" disabled={busy !== null} onPress={save} style={styles.half} />
                <Button label="Share" icon="share-outline" variant="gray" loading={busy === 'share'} loadingLabel="Sharing…" disabled={busy !== null} onPress={share} style={styles.half} />
              </View>
            </>
          ) : null}
          {delivered && !billing.receivedConfirmedAt ? (
            <Button label="Confirm Receipt" icon="checkmark-done-outline" variant="tinted" loading={busy === 'received'} loadingLabel="Sending…" disabled={busy !== null} onPress={received} />
          ) : null}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  late: { ...type.footnote, marginHorizontal: 16, marginTop: -12, marginBottom: 20, color: colors.red },
  actions: { gap: 12, marginBottom: 28 },
  pair: { flexDirection: 'row', gap: 12 },
  half: { flex: 1 },
});
