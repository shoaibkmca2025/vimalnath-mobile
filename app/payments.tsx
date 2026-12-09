import Ionicons from '@expo/vector-icons/Ionicons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, AppState, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { InsetGroup } from '@/components/InsetGroup';
import { Screen } from '@/components/Screen';
import { formatINR } from '@/data/shop';
import { fetchPayments, type Statement, type StatementBill, type StatementPayment } from '@/lib/admin-sync';
import { colors, radius, tabularNums, type } from '@/theme';

/** While the screen is open it asks the shop again this often, so a payment staff record shows up by itself. */
const REFRESH_MS = 30_000;

const METHODS: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', card: 'Card', other: 'Other', return: 'Return refund', store_credit: 'Store credit', adjustment: 'Adjusted by the shop' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "19 Dec 2026" from 2026-12-19, without the time zone moving it a day. */
const dayLabel = (day: string) => {
  const [year, month, date] = day.split('-').map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]} ${year}`;
};
const timeLabel = (at: Date) => `${at.getHours() % 12 || 12}:${String(at.getMinutes()).padStart(2, '0')} ${at.getHours() < 12 ? 'am' : 'pm'}`;

/**
 * Payments (the menu's former "User" row; the card above it opens the profile): what this customer has paid Vimalnath,
 * and what is left on each bill, exactly as the shop records it in the admin.
 */
export default function PaymentsScreen() {
  const [statement, setStatement] = useState<Statement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const loading = useRef(false);

  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      setStatement(await fetchPayments());
      setUpdatedAt(new Date());
      setError(null);
    } catch (problem) {
      // The last figures stay on screen; only the note under them says they couldn't be updated.
      setError(problem instanceof Error ? problem.message : 'Couldn’t reach Vimalnath.');
    } finally {
      loading.current = false;
    }
  }, []);

  // Now, while the screen is open, and whenever the app comes back to the front.
  useFocusEffect(
    useCallback(() => {
      void load();
      const timer = setInterval(() => void load(), REFRESH_MS);
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') void load();
      });
      return () => {
        clearInterval(timer);
        subscription.remove();
      };
    }, [load]),
  );

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  return (
    <Screen
      title="Payments"
      subtitle="What you’ve paid Vimalnath, and what’s left"
      back={{ fallback: '/', label: 'Back' }}
      grouped
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colors.tint} colors={[colors.tint]} />}
    >
      {!statement ? (
        error ? (
          <EmptyState icon="cloud-offline-outline" title="Can’t Load Payments" message={`${error} Pull down to try again.`} />
        ) : (
          <ActivityIndicator style={styles.loading} color={colors.tint} accessibilityLabel="Loading payments" />
        )
      ) : (
        <>
          <Summary statement={statement} />

          {statement.bills.length ? (
            <InsetGroup header="Bills">
              {statement.bills.map((bill) => (
                <BillRow key={`${bill.kind}-${bill.id}`} bill={bill} />
              ))}
            </InsetGroup>
          ) : (
            <EmptyState icon="receipt-outline" title="No Bills Yet" message="Your orders and the shop’s bills show here, with what you’ve paid on each." />
          )}

          {statement.payments.length > 0 && (
            <InsetGroup header="Payments received">
              {statement.payments.map((payment) => (
                <PaymentRow key={payment.id} payment={payment} />
              ))}
            </InsetGroup>
          )}

          <Text style={[styles.footnote, error ? { color: colors.red } : null]}>
            {error
              ? `Couldn’t update just now: ${error}`
              : `Updated ${updatedAt ? timeLabel(updatedAt) : ''}. A payment shows here as soon as Vimalnath records it.`}
          </Text>
        </>
      )}
    </Screen>
  );
}

function Summary({ statement }: { statement: Statement }) {
  const settled = statement.billed > 0 && statement.outstanding === 0;
  return (
    <View style={styles.summary} accessible accessibilityLabel={`Outstanding ${formatINR(statement.outstanding)}. Paid ${formatINR(statement.paid)} of ${formatINR(statement.billed)}.${statement.overdue ? ` ${formatINR(statement.overdue)} overdue.` : ''}`}>
      <Text style={styles.summaryLabel}>Outstanding</Text>
      <Text style={[styles.summaryAmount, statement.overdue > 0 ? { color: colors.red } : settled ? { color: colors.green } : null]}>{formatINR(statement.outstanding)}</Text>
      <Text style={styles.summaryDetail}>
        Paid {formatINR(statement.paid)} of {formatINR(statement.billed)}
      </Text>
      {statement.overdue > 0 ? (
        <View style={[styles.pill, { backgroundColor: colors.redFill }]}>
          <Ionicons name="alert-circle" size={15} color={colors.red} />
          <Text style={[styles.pillText, { color: colors.red }]}>{formatINR(statement.overdue)} overdue</Text>
        </View>
      ) : settled ? (
        <View style={[styles.pill, { backgroundColor: 'rgba(36, 138, 61, 0.12)' }]}>
          <Ionicons name="checkmark-circle" size={15} color={colors.green} />
          <Text style={[styles.pillText, { color: colors.green }]}>All paid. Thank you!</Text>
        </View>
      ) : null}
    </View>
  );
}

/** "Overdue · 10 days", "Due 19 Dec 2026", "Not due yet", "Paid": what's next for the bill, in its colour. */
function stateOf(bill: StatementBill): { label: string; color: string } {
  switch (bill.state) {
    case 'paid':
      return { label: 'Paid', color: colors.green };
    case 'overdue':
      return { label: `Overdue · ${bill.lateDays} ${bill.lateDays === 1 ? 'day' : 'days'}`, color: colors.red };
    case 'due':
      return { label: `Due ${dayLabel(bill.due!)}`, color: colors.orange };
    case 'noBill':
      return { label: 'Price to be confirmed', color: colors.secondaryLabel };
    default:
      return { label: 'Not due yet', color: colors.secondaryLabel };
  }
}

function BillRow({ bill }: { bill: StatementBill }) {
  const state = stateOf(bill);
  const kind = bill.kind === 'bill' ? 'Shop bill' : bill.kind === 'adjustment' ? 'Account' : 'Order';
  const meta = [`${kind} · ${dayLabel(bill.date)}`, bill.invoice ? `Invoice ${bill.invoice}` : ''].filter(Boolean).join(' · ');
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={`${kind} ${bill.number}, ${dayLabel(bill.date)}. Bill ${formatINR(bill.amount)}, paid ${formatINR(bill.paid)}, ${formatINR(bill.remaining)} left. ${state.label}.`}
    >
      <View style={styles.rowText}>
        <Text style={type.headline}>{bill.number}</Text>
        <Text style={styles.rowDetail}>{meta}</Text>
        <Text style={styles.rowDetail}>
          Bill {formatINR(bill.amount)} · Paid {formatINR(bill.paid)}
        </Text>
      </View>
      <View style={styles.rowEnd}>
        <Text style={[styles.rowAmount, bill.state === 'overdue' ? { color: colors.red } : null]}>{formatINR(bill.remaining)}</Text>
        <Text style={[styles.rowState, { color: state.color }]}>{state.label}</Text>
      </View>
    </View>
  );
}

function PaymentRow({ payment }: { payment: StatementPayment }) {
  const method = METHODS[payment.method] ?? payment.method;
  return (
    <View style={styles.row} accessible accessibilityLabel={`${formatINR(payment.amount)} by ${method} for ${payment.against}, ${dayLabel(payment.date)}`}>
      <View style={styles.paymentIcon}>
        <Ionicons name="checkmark" size={16} color={colors.green} />
      </View>
      <View style={styles.rowText}>
        <Text style={type.headline}>{formatINR(payment.amount)}</Text>
        <Text style={styles.rowDetail}>
          {method} · for {payment.against}
        </Text>
      </View>
      <Text style={styles.rowDate}>{dayLabel(payment.date)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  loading: { marginTop: 40 },
  summary: { marginBottom: 24, padding: 20, borderRadius: radius.lg, backgroundColor: colors.card },
  summaryLabel: { ...type.subheadline, color: colors.secondaryLabel },
  summaryAmount: { ...type.largeTitle, marginTop: 2, ...tabularNums },
  summaryDetail: { ...type.subheadline, marginTop: 4, color: colors.secondaryLabel, ...tabularNums },
  pill: { flexDirection: 'row', alignSelf: 'flex-start', alignItems: 'center', gap: 6, marginTop: 12, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  pillText: { ...type.subheadline, fontWeight: '600' },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  rowText: { flex: 1.4 },
  rowDetail: { ...type.footnote, marginTop: 2, color: colors.secondaryLabel },
  rowEnd: { flex: 1, alignItems: 'flex-end' },
  rowAmount: { ...type.headline, ...tabularNums },
  rowState: { ...type.footnote, marginTop: 2, fontWeight: '600', textAlign: 'right' },
  rowDate: { ...type.footnote, color: colors.secondaryLabel },
  paymentIcon: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: 'rgba(36, 138, 61, 0.12)' },
  footnote: { ...type.footnote, marginTop: 4, marginHorizontal: 4, color: colors.secondaryLabel, textAlign: 'center' },
});
