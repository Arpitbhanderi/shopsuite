import type { EMI, Payment } from '../types/index';
import { toDate } from '../utils/index';

// One place that answers "where does this installment plan stand?", used by
// the invoice widget, the Collection Hub, the customer page and the dashboard.

export type CollectionBucket = 'overdue' | 'today' | 'upcoming' | 'completed' | 'defaulted';

const DAY = 86400000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Whole days an unpaid installment is past its due date (0 if not late or paid). */
export function daysPastDue(p: Payment, now = new Date()) {
  const due = toDate(p.payment_date);
  if (!due || p.status !== 'Remaining') return 0;
  return Math.max(0, Math.floor((startOfDay(now).getTime() - startOfDay(due).getTime()) / DAY));
}

export interface PlanStatus {
  total: number;
  paid: number;
  remaining: number;
  paidCount: number;
  count: number;
  /** The next unpaid installment, if any. */
  next?: Payment;
  overdue: { count: number; amount: number; days: number; list: Payment[] };
  dueToday: Payment[];
  lateFeesDue: number;
  lateFeesPaid: number;
  bucket: CollectionBucket;
  /** The AutoPay subscription may charge the customer itself. */
  autopay: boolean;
}

const AUTOPAY_CHARGES = ['created', 'authenticated', 'active', 'pending', 'halted', 'paused'];

export function planStatus(plan: EMI | undefined, payments: Payment[], now = new Date()): PlanStatus {
  const list = payments.filter((p) => !plan || p.emi_id === plan.id).sort((a, b) => a.payment_number - b.payment_number);
  const today = dayKey(now);
  const paidList = list.filter((p) => p.status === 'Done');
  const unpaid = list.filter((p) => p.status === 'Remaining');
  const late = unpaid.filter((p) => daysPastDue(p, now) > 0);
  const dueToday = unpaid.filter((p) => {
    const d = toDate(p.payment_date);
    return d && dayKey(d) === today;
  });
  const sum = (xs: Payment[]) => Math.round(xs.reduce((n, p) => n + Number(p.amount || 0), 0) * 100) / 100;
  const fees = (status: string) =>
    list.filter((p) => p.late_fee_status === status).reduce((n, p) => n + Number(p.late_fee || 0), 0);
  const bucket: CollectionBucket =
    plan?.subscription_status === 'Defaulted'
      ? 'defaulted'
      : !unpaid.length
        ? 'completed'
        : late.length
          ? 'overdue'
          : dueToday.length
            ? 'today'
            : 'upcoming';
  return {
    total: sum(list),
    paid: sum(paidList),
    remaining: sum(unpaid),
    paidCount: paidList.length,
    count: list.length,
    next: unpaid[0],
    overdue: { count: late.length, amount: sum(late), days: late.reduce((n, p) => Math.max(n, daysPastDue(p, now)), 0), list: late },
    dueToday,
    lateFeesDue: fees('due'),
    lateFeesPaid: fees('paid'),
    bucket,
    autopay: !!plan?.razorpay?.subscription_id && AUTOPAY_CHARGES.includes(plan.razorpay.status || ''),
  };
}

/** Days until a date (negative when past). */
export function daysUntil(value: any, now = new Date()) {
  const d = toDate(value);
  if (!d) return null;
  return Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / DAY);
}

export const BUCKET_LABEL: Record<CollectionBucket, string> = {
  overdue: 'Overdue',
  today: 'Due today',
  upcoming: 'Upcoming',
  completed: 'Completed',
  defaulted: 'Defaulted',
};
