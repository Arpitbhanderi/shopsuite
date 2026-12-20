import type { EMI, InstallmentHistoryEntry, Payment } from '../types/index';
import { toDate } from '../utils/index';

export type InstallmentEventKind = InstallmentHistoryEntry['action'];

export interface InstallmentEvent extends Omit<InstallmentHistoryEntry, 'id'> {
  id: string;
  plan?: EMI;
  payment?: Payment;
  /** Built from older records that were saved before history was kept. */
  legacy?: boolean;
}

export const EVENT_LABELS: Record<InstallmentEventKind, string> = {
  paid: 'Payment received',
  undone: 'Payment undone',
  edited: 'Details corrected',
  created: 'Plan created',
  status: 'Status changed',
  autopay: 'AutoPay',
  late_fee: 'Late fee',
  link: 'Payment link',
};

const iso = (value: any) => toDate(value)?.toISOString() || '';
// A received date alone (YYYY-MM-DD) is shown at midday so it sorts on the right day in India.
const dayIso = (day?: string | null) => (day ? `${day}T06:30:00.000Z` : '');

/** Every recorded installment event, newest first. */
export function buildInstallmentEvents(emis: EMI[], payments: Payment[]): InstallmentEvent[] {
  const planById = new Map(emis.map((e) => [e.id, e]));
  const events: InstallmentEvent[] = [];
  for (const plan of emis) {
    const history = plan.history || [];
    for (const h of history) events.push({ ...h, plan });
    if (!history.some((h) => h.action === 'created'))
      events.push({
        id: `${plan.id}:created`,
        at: iso(plan.created_at),
        action: 'created',
        by: plan.created_by || '',
        amount: Number(plan.amount) || 0,
        plan,
        legacy: true,
      });
  }
  for (const payment of payments) {
    const plan = planById.get(payment.emi_id);
    const history = payment.history || [];
    for (const h of history) events.push({ ...h, plan, payment });
    // Paid before history was kept: show it from what the record still holds.
    if (payment.status === 'Done' && !history.some((h) => h.action === 'paid'))
      events.push({
        id: `${payment.id}:paid`,
        at: payment.recorded_at || dayIso(payment.received_at) || iso(payment.updated_at),
        action: 'paid',
        by: payment.received_by || '',
        amount: Number(payment.amount) || 0,
        mode: payment.mode || '',
        reference: payment.reference_id || '',
        received_at: payment.received_at || '',
        note: payment.notes || '',
        plan,
        payment,
        legacy: true,
      });
  }
  return events.filter((e) => e.at).sort((a, b) => b.at.localeCompare(a.at));
}

/** The date money for a paid installment came in. */
export const receivedOn = (p: Payment) => p.received_at || p.recorded_at?.slice(0, 10) || '';

/** The most recent paid installment of a plan. */
export function lastPaid(list: Payment[]): Payment | undefined {
  return list
    .filter((p) => p.status === 'Done')
    .sort(
      (a, b) =>
        receivedOn(b).localeCompare(receivedOn(a)) ||
        String(b.recorded_at || '').localeCompare(String(a.recorded_at || '')) ||
        b.payment_number - a.payment_number,
    )[0];
}

const DAY = 86400000;
/** Unpaid installments past their due date, and how late the oldest one is. */
export function overdueOf(list: Payment[], now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const late = list.filter((p) => {
    const d = toDate(p.payment_date);
    return p.status === 'Remaining' && d && d < today;
  });
  const oldest = late.reduce(
    (n, p) => Math.max(n, Math.floor((today.getTime() - toDate(p.payment_date)!.getTime()) / DAY)),
    0,
  );
  return { count: late.length, amount: late.reduce((n, p) => n + Number(p.amount || 0), 0), days: oldest };
}

export const daysLate = (p: Payment, now = new Date()) => {
  const d = toDate(p.payment_date);
  if (!d || p.status !== 'Remaining') return 0;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.max(0, Math.floor((today.getTime() - d.getTime()) / DAY));
};

/** Date and time in India for a history entry. */
export const when = (at: string) => {
  const d = new Date(at);
  return Number.isFinite(d.getTime()) ? d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : at;
};
