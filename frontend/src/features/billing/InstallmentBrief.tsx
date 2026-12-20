import type { EMI, Payment } from '../../types/index';
import { planStatus } from '../../domain/installments';
import { AUTOPAY_STATUS } from '../../services/razorpay';
import { money } from '../../components/ShopUI';
import { formatDate } from '../../utils/index';
import { Badge, EntityLink, type Tone } from '../../ui';

const AUTOPAY_TONE: Record<string, Tone> = {
  created: 'warn',
  authenticated: 'info',
  active: 'good',
  pending: 'bad',
  halted: 'bad',
  paused: 'muted',
  cancelled: 'muted',
  completed: 'good',
  expired: 'muted',
};

/** AutoPay state of a plan as a badge: waiting for approval, active, failed, or not set up. */
export function AutoPayBadge({ plan }: { plan: EMI }) {
  const rp = plan.razorpay;
  if (rp?.subscription_id) {
    const s = AUTOPAY_STATUS[rp.status || ''];
    return <Badge tone={AUTOPAY_TONE[rp.status || ''] || 'muted'}>AutoPay · {s?.label || rp.status}</Badge>;
  }
  if (plan.collection_method === 'Razorpay AutoPay') return <Badge tone="bad">AutoPay not set up</Badge>;
  return null;
}

/** One line about an invoice's installment plan for lists: progress, next or overdue, and AutoPay. */
export default function InstallmentBrief({ plan, payments }: { plan?: EMI; payments: Payment[] }) {
  if (!plan) return null;
  const s = planStatus(plan, payments);
  return (
    <span className="ui-brief">
      <EntityLink kind="plan" id={plan.id} title="Open installments">
        EMI {s.paidCount}/{s.count} paid
      </EntityLink>
      {s.overdue.count > 0 ? (
        <Badge tone="bad">
          {money(s.overdue.amount)} overdue · {s.overdue.days}d
        </Badge>
      ) : s.next ? (
        <small>
          next {formatDate(s.next.payment_date)} · {money(s.next.amount)}
        </small>
      ) : (
        <Badge tone="good">All paid</Badge>
      )}
      <AutoPayBadge plan={plan} />
    </span>
  );
}
