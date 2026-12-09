import { formatMoney } from './purchases.ts';
import type { GstSettings } from './types';

/** The Ledger (server/src/ledger.ts): account statements for customers and suppliers, built from bills, payments and returns. */
export type LedgerParty = 'customer' | 'supplier';

export type Ageing = { notDue: number; d0_30: number; d31_60: number; d61_90: number; d90: number; overdue: number; advance: number };

export type LedgerAccount = {
  party: LedgerParty;
  id: number;
  name: string;
  phone: string;
  gstin: string;
  address: string;
  closed: boolean;
  debit: number;
  credit: number;
  /** In the party's own direction: positive = the customer owes the shop / the shop owes the supplier. */
  balance: number;
  lastEntry: string | null;
  ageing: Ageing;
};

export type LedgerLineType =
  | 'opening'
  | 'journal'
  | 'adjustment_cancelled'
  | 'sale'
  | 'sale_cancelled'
  | 'payment'
  | 'payment_cancelled'
  | 'return'
  | 'exchange'
  | 'refund'
  | 'purchase'
  | 'purchase_cancelled'
  | 'debit_note'
  | 'refund_received';

export type LedgerLine = {
  ref: string;
  date: string;
  voucher: string;
  type: LedgerLineType;
  particulars: string;
  debit: number;
  credit: number;
  balance: number;
  link?: string;
  method?: string;
  by?: string;
};

export type OpenItem = { ref: string; id?: string; kind: 'order' | 'bill' | 'purchase' | 'other'; voucher: string; date: string; due: string | null; amount: number; remaining: number; link?: string };

export type LedgerStatement = {
  account: LedgerAccount;
  from: string;
  to: string;
  opening: number;
  lines: LedgerLine[];
  totals: { debit: number; credit: number };
  closing: number;
  openItems: OpenItem[];
  ageing: Ageing;
  business: GstSettings;
  note: string;
};

export type LedgerSummary = {
  asOf: string;
  financialYear: { from: string; to: string; label: string };
  receivable: number;
  customerAdvances: number;
  payable: number;
  supplierAdvances: number;
  customersOwing: number;
  suppliersOwed: number;
  receivedToday: number;
  receivedMonth: number;
  billedMonth: number;
  paidToday: number;
  paidMonth: number;
  purchasedMonth: number;
  customerAgeing: Ageing;
  supplierAgeing: Ageing;
  topDebtors: { id: number; name: string; balance: number; overdue: number }[];
  topCreditors: { id: number; name: string; balance: number; overdue: number }[];
};

export type JournalEntry = { ref: string; party: LedgerParty; partyId: number; name: string; date: string; voucher: string; type: LedgerLineType; particulars: string; debit: number; credit: number; method?: string; link?: string };

export type PaymentEntry = { way: 'received' | 'paid'; partyId: number; name: string; date: string; voucher: string; cancelled: boolean; against: string; method: string; note: string; by: string; amount: number };
export type PaymentTotal = { key: string; received: number; paid: number };
export type PaymentsReport = { from: string; to: string; entries: PaymentEntry[]; byDay: PaymentTotal[]; byMonth: PaymentTotal[]; byMethod: PaymentTotal[]; totals: { received: number; paid: number } };

export type LedgerAdjustment = {
  id: string;
  party: LedgerParty;
  partyId: number;
  name: string;
  date: string;
  kind: 'opening' | 'journal';
  debit: number;
  credit: number;
  note: string;
  createdBy: string;
  createdAt: string;
  cancelledBy?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
};

export type AuditEntry = { id: string; at: string; by: string; summary: string; to?: string | null };

export type LedgerSettings = { ledgerStatementNote: string; ledgerDefaultPeriod: 'fy' | 'month' | 'quarter' | 'all' };

export const TYPE_LABEL: Record<LedgerLineType, string> = {
  opening: 'Opening',
  journal: 'Journal',
  adjustment_cancelled: 'Reversal',
  sale: 'Sale',
  sale_cancelled: 'Reversal',
  payment: 'Payment',
  payment_cancelled: 'Reversal',
  return: 'Return',
  exchange: 'Exchange',
  refund: 'Refund',
  purchase: 'Purchase',
  purchase_cancelled: 'Reversal',
  debit_note: 'Credit note',
  refund_received: 'Refund',
};

export const LEDGER_METHODS: Record<string, string> = { cash: 'Cash', upi: 'UPI', bank: 'Bank transfer', cheque: 'Cheque', card: 'Card', other: 'Other', original: 'Original method' };

export const AGEING_BUCKETS: { key: keyof Ageing; label: string }[] = [
  { key: 'notDue', label: 'Not due' },
  { key: 'd0_30', label: '0–30 days' },
  { key: 'd31_60', label: '31–60 days' },
  { key: 'd61_90', label: '61–90 days' },
  { key: 'd90', label: '90+ days' },
];

/** "₹1,200 Dr": a customer owes (Dr) or has paid ahead (Cr); the shop owes a supplier (Cr) or has paid ahead (Dr). */
export function balanceText(party: LedgerParty, balance: number) {
  if (Math.abs(balance) < 0.005) return formatMoney(0);
  const owing = balance > 0;
  const side = party === 'customer' ? (owing ? 'Dr' : 'Cr') : owing ? 'Cr' : 'Dr';
  return `${formatMoney(Math.abs(balance))} ${side}`;
}

/** Whether a line is a payment that can still be cancelled from the ledger (one not already reversed). */
export const cancellable = (line: LedgerLine, lines: LedgerLine[]) =>
  line.type === 'payment' && /^(OP|BP|SP)-\d+$/.test(line.voucher) && !lines.some((other) => other.voucher === line.voucher && other.type === 'payment_cancelled');

/** An adjustment line that can still be cancelled. */
export const adjustmentId = (line: LedgerLine, lines: LedgerLine[]) =>
  (line.type === 'opening' || line.type === 'journal') && /^(OB|JV)-\d+$/.test(line.voucher) && !lines.some((other) => other.voucher === line.voucher && other.type === 'adjustment_cancelled')
    ? line.voucher.slice(3)
    : null;

/** A key for one payment form, so pressing Save twice records it once. */
export const formKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const partyPath = (party: LedgerParty) => (party === 'customer' ? 'customers' : 'suppliers');

/** The statement's rows as CSV cells: opening, each line, closing. */
export function statementRows(statement: LedgerStatement) {
  const party = statement.account.party;
  return [
    [statement.from, '', 'Opening', 'Balance brought forward', '', '', balanceText(party, statement.opening)],
    ...statement.lines.map((line) => [line.date, line.voucher, TYPE_LABEL[line.type], line.particulars, line.debit || '', line.credit || '', balanceText(party, line.balance)]),
    [statement.to, '', 'Closing', 'Balance carried forward', statement.totals.debit, statement.totals.credit, balanceText(party, statement.closing)],
  ];
}
export const STATEMENT_HEADER = ['Date', 'Voucher', 'Type', 'Particulars', 'Debit', 'Credit', 'Balance'];
