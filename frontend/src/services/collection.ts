import type { EMI, Payment } from '../types/index';

/** Choices for "How the customer pays". UPI and bank mandates are set up through Razorpay AutoPay. */
export const COLLECTION_METHODS = ['Cash', 'UPI', 'Cheque', 'Razorpay AutoPay', 'Mixed'];
/** Older plans may still say 'UPI mandate' or 'Bank mandate'; those stay valid and are shown as they are. */
const LEGACY_METHODS = ['UPI mandate', 'Bank mandate'];
/** The choices for a dropdown, keeping a plan's older value so editing it does not clear it. */
export const methodChoices = (current?: string) =>
  current && LEGACY_METHODS.includes(current) ? [...COLLECTION_METHODS, current] : COLLECTION_METHODS;

export interface Collection {
  key: string;
  label: string;
  /** razorpay: from the subscription; set: chosen on the plan; payments: guessed from paid installments. */
  source: 'razorpay' | 'set' | 'payments' | 'none';
  tone: string;
}

const RZP = 'bg-sky-100 text-sky-800';
const TONES: Record<string, string> = {
  Cash: 'bg-emerald-100 text-emerald-800',
  UPI: 'bg-violet-100 text-violet-800',
  'UPI mandate': 'bg-indigo-100 text-indigo-800',
  'Bank mandate': 'bg-amber-100 text-amber-800',
  Cheque: 'bg-stone-200 text-stone-800',
  Mixed: 'bg-gray-200 text-gray-800',
};

/** How a plan is collected: Razorpay first, then the method set on the plan, then its paid installments. */
export function collectionOf(plan: EMI, payments: Payment[] = []): Collection {
  const rzp = plan.razorpay;
  if (rzp?.subscription_id) {
    const method = String(rzp.payment_method || '').toLowerCase();
    if (method === 'upi') return { key: 'rzp-upi', label: 'Razorpay · UPI AutoPay', source: 'razorpay', tone: RZP };
    if (['emandate', 'nach', 'netbanking'].includes(method))
      return { key: 'rzp-bank', label: 'Razorpay · Bank mandate', source: 'razorpay', tone: RZP };
    if (method === 'card') return { key: 'rzp-card', label: 'Razorpay · Card', source: 'razorpay', tone: RZP };
    if (rzp.status === 'created')
      return { key: 'rzp-waiting', label: 'Razorpay · awaiting approval', source: 'razorpay', tone: RZP };
    return { key: 'rzp-other', label: 'Razorpay AutoPay', source: 'razorpay', tone: RZP };
  }
  if (plan.collection_method)
    return plan.collection_method === 'Razorpay AutoPay'
      ? { key: 'rzp-unlinked', label: 'Razorpay AutoPay · not linked', source: 'set', tone: RZP }
      : LEGACY_METHODS.includes(plan.collection_method)
        ? {
            key: 'mandate',
            label: `${plan.collection_method} (outside Razorpay)`,
            source: 'set',
            tone: TONES[plan.collection_method],
          }
        : {
            key: plan.collection_method,
            label: plan.collection_method,
            source: 'set',
            tone: TONES[plan.collection_method] || TONES.Mixed,
          };
  const modes = new Set(
    payments
      .filter((p) => p.status === 'Done' && p.emi_id === plan.id)
      .map((p) => (/^pay_/.test(p.reference_id || '') ? 'Razorpay' : p.mode || 'Cash')),
  );
  if (!modes.size) return { key: 'not-set', label: 'Not set', source: 'none', tone: 'bg-gray-100 text-gray-500' };
  if (modes.size > 1) return { key: 'Mixed', label: 'Mixed', source: 'payments', tone: TONES.Mixed };
  const only = [...modes][0];
  if (only === 'Mandate')
    return { key: 'mandate', label: 'Mandate (outside Razorpay)', source: 'payments', tone: TONES['Bank mandate'] };
  if (only === 'Cash' || only === 'UPI' || only === 'Cheque')
    return { key: only, label: only, source: 'payments', tone: TONES[only] };
  return { key: 'Mixed', label: only, source: 'payments', tone: TONES.Mixed };
}

/** Filter choices for the plans list, in display order. */
export const COLLECTION_FILTERS: Array<[string, string]> = [
  ['', 'All payment methods'],
  ['rzp', 'Razorpay AutoPay (all)'],
  ['rzp-upi', 'Razorpay · UPI AutoPay'],
  ['rzp-bank', 'Razorpay · Bank mandate'],
  ['rzp-card', 'Razorpay · Card'],
  ['rzp-waiting', 'Razorpay · awaiting approval'],
  ['mandate', 'Mandate outside Razorpay (older plans)'],
  ['Cash', 'Cash'],
  ['UPI', 'UPI'],
  ['Cheque', 'Cheque'],
  ['Mixed', 'Mixed'],
  ['not-set', 'Not set'],
];
export const matchesCollection = (c: Collection, filter: string) =>
  !filter || (filter === 'rzp' ? c.key.startsWith('rzp') && c.key !== 'rzp-unlinked' : c.key === filter);
