import { CheckCircle2, FilePlus2, IndianRupee, Link2, PencilLine, Repeat, RotateCcw, Tag } from 'lucide-react';
import { EVENT_LABELS, when, type InstallmentEvent } from '../services/installmentHistory';
import { formatDate } from '../utils/index';
import { money } from './ShopUI';

const ICONS = {
  paid: CheckCircle2,
  undone: RotateCcw,
  edited: PencilLine,
  created: FilePlus2,
  status: Tag,
  autopay: Repeat,
  late_fee: IndianRupee,
  link: Link2,
};
const TONES = {
  paid: 'text-green-700 bg-green-50 border-green-200',
  undone: 'text-red-700 bg-red-50 border-red-200',
  edited: 'text-amber-700 bg-amber-50 border-amber-200',
  created: 'text-blue-700 bg-blue-50 border-blue-200',
  status: 'text-violet-700 bg-violet-50 border-violet-200',
  autopay: 'text-sky-700 bg-sky-50 border-sky-200',
  late_fee: 'text-orange-700 bg-orange-50 border-orange-200',
  link: 'text-teal-700 bg-teal-50 border-teal-200',
};

const value = (v: any) => (v === '' || v === null || v === undefined ? '—' : String(v));

/** What happened, in one line, for an installment event. */
export function eventSummary(e: InstallmentEvent) {
  const n = e.payment ? `EMI ${e.payment.payment_number}${e.plan ? ` of ${e.plan.total_emis}` : ''}` : '';
  if (e.action === 'paid' || e.action === 'undone')
    return [n, e.amount !== undefined ? money(e.amount) : '', e.action === 'paid' && e.mode]
      .filter(Boolean)
      .join(' · ');
  if (e.action === 'edited' && e.payment) {
    const parts = [];
    if (e.before && e.before.received_at !== e.received_at)
      parts.push(`date ${formatDate(e.before.received_at)} → ${formatDate(e.received_at)}`);
    if (e.before && e.before.mode !== e.mode) parts.push(`mode ${value(e.before.mode)} → ${value(e.mode)}`);
    if (e.before && e.before.reference !== e.reference)
      parts.push(`reference ${value(e.before.reference)} → ${value(e.reference)}`);
    return [n, parts.join(', ') || 'note updated'].join(' · ');
  }
  if (e.action === 'late_fee' || e.action === 'link') return [n, e.note].filter(Boolean).join(' · ');
  if (e.action === 'created')
    return [e.note, e.amount ? `financed ${money(e.amount)}` : ''].filter(Boolean).join(' · ');
  if (e.changes?.length)
    return e.changes
      .map((c) => `${c.field}: ${value(c.before)} → ${value(c.after)}`)
      .join(', ')
      .slice(0, 300);
  return e.note || '';
}

export const eventTime = (e: InstallmentEvent) => (e.legacy && !e.payment?.recorded_at ? formatDate(e.at) : when(e.at));

export default function InstallmentTimeline({
  events,
  showPlan = false,
  empty = 'No history yet.',
}: {
  events: InstallmentEvent[];
  showPlan?: boolean;
  empty?: string;
}) {
  if (!events.length) return <p className="text-sm text-gray-500 py-4">{empty}</p>;
  return (
    <ol className="space-y-2" aria-label="Installment history">
      {events.map((e) => {
        const Icon = ICONS[e.action];
        return (
          <li key={e.id} data-history-event={e.action} className="flex gap-3 items-start">
            <span className={`mt-0.5 rounded-full border p-1.5 ${TONES[e.action]}`}>
              <Icon size={14} />
            </span>
            <div className="min-w-0 flex-1 border-b pb-2">
              <div className="flex flex-wrap justify-between gap-x-3">
                <p className="font-medium text-sm">
                  {EVENT_LABELS[e.action]}
                  {showPlan && e.plan && (
                    <span className="text-gray-500 font-normal">
                      {' '}
                      · {e.plan.customer_name} · {e.plan.product_name}
                    </span>
                  )}
                </p>
                <p className="text-xs text-gray-500 whitespace-nowrap">{eventTime(e)}</p>
              </div>
              <p className="text-sm text-gray-700">{eventSummary(e)}</p>
              <p className="text-xs text-gray-500">
                {e.by ? `By ${e.by}${e.role ? ` (${e.role})` : ''}` : 'Recorded before staff names were saved'}
                {e.action === 'paid' && e.received_at && e.received_at !== e.at.slice(0, 10) && !e.legacy
                  ? ` · received ${formatDate(e.received_at)}`
                  : ''}
                {e.reference && e.action === 'paid' ? ` · Ref ${e.reference}` : ''}
                {e.note && e.action !== 'created' ? ` · “${e.note}”` : ''}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
