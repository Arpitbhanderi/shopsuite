import { useMemo, useState } from 'react';
import { CalendarPlus, Phone, Search } from 'lucide-react';
import type { EMI, Payment } from '../../types/index';
import { useUIStore } from '../../store/index';
import { canOpen, useAccess } from '../../services/access';
import { useShopData } from '../../data/shopData';
import { dayKey, daysPastDue, daysUntil, planStatus, type PlanStatus } from '../../domain/installments';
import { openPromises } from '../../domain/visits';
import { setPaymentStatus } from '../../services/paymentActions';
import { installmentMessage } from '../../services/customerMessages';
import { receivedOn } from '../../services/installmentHistory';
import { CustomerMessageActions } from '../../components/CustomerMessageActions';
import ActionMenu from '../../components/ActionMenu';
import MarkPaid from '../../components/MarkPaid';
import PaymentDialog, { type PaymentDialogState } from '../../components/PaymentDialog';
import CollectDialog, { CollectMenuItems, type CollectState } from '../../components/InstallmentCollect';
import { money } from '../../components/ShopUI';
import EMIs from '../../components/EMIs';
import Payments from '../../components/Payments';
import InstallmentHistory from '../../components/InstallmentHistory';
import Reports from '../../components/Reports';
import InstallmentDashboardPage from '../../components/InstallmentDashboardPage';
import { formatDate } from '../../utils/index';
import { Badge, EmptyState, EntityLink, Figure, Skeleton, toast } from '../../ui';
import { confirmManualOnAutopay } from '../records/InstallmentSchedule';
import { PlanVisitDialog, PromiseCard } from '../visits/VisitList';
import TestAutoPayNotice from './TestAutoPayNotice';

// One place for everything about installments. The first tabs are work queues
// (who to collect from now); the rest are the existing plan, payment, history,
// report and dashboard screens.

export type HubTab =
  'overdue' | 'today' | 'upcoming' | 'promises' | 'plans' | 'payments' | 'history' | 'reports' | 'dashboard';
const QUEUES: HubTab[] = ['overdue', 'today', 'upcoming', 'promises'];
const LABEL: Record<HubTab, string> = {
  overdue: 'Overdue',
  today: 'Due today',
  upcoming: 'Coming up',
  promises: 'Promises',
  plans: 'All plans',
  payments: 'Payments',
  history: 'History',
  reports: 'Reports',
  dashboard: 'Dashboard',
};
const QUEUE_TITLE: Partial<Record<HubTab, string>> = {
  overdue: 'Overdue installments',
  today: 'Installments due today',
  upcoming: 'Installments coming up',
  promises: 'Promises to pay',
};
const QUEUE_HINT: Partial<Record<HubTab, string>> = {
  overdue: 'Oldest first. Collect, record a visit or send a reminder from each card.',
  today: 'Plans with an installment due today and nothing older unpaid.',
  upcoming: 'The next installment of each plan, soonest first.',
  promises: 'Customers who promised a payment date on their last visit.',
};
/** Old page ids open the matching hub tab, so existing links keep working. */
export const LEGACY_TAB: Record<string, HubTab> = {
  emis: 'plans',
  payments: 'payments',
  'emi-history': 'history',
  'emi-reports': 'reports',
  'emi-dashboard': 'dashboard',
};

interface Row {
  plan: EMI;
  list: Payment[];
  status: PlanStatus;
  /** The installment to act on: the oldest unpaid one. */
  target?: Payment;
}

/** bare: the app's area bar shows the tabs, so the hub shows only its content. */
export default function CollectionHub({ tab: forced, bare = false }: { tab?: HubTab; bare?: boolean }) {
  const params = useUIStore((s) => s.pageParams);
  const setCurrentPage = useUIStore((s) => s.setCurrentPage);
  const { staff } = useAccess();
  // A tab that shows an older screen follows that screen's access rule.
  const allowed = (t: HubTab) => {
    const page = Object.keys(LEGACY_TAB).find((k) => LEGACY_TAB[k] === t);
    return !staff || !page || canOpen(staff.role, page);
  };
  const asked: HubTab = forced || (params.tab as HubTab) || 'overdue';
  const tab: HubTab = LABEL[asked] && allowed(asked) ? asked : 'overdue';
  const go = (t: HubTab) => setCurrentPage('collections', t === 'overdue' ? {} : { tab: t });
  const legacy = !QUEUES.includes(tab);

  return (
    <div className="ui-hub">
      {bare ? (
        <TestAutoPayNotice />
      ) : (
        <div className="ui-hub-head">
          <h1>Collections</h1>
          <TestAutoPayNotice />
          <div className="ui-tabs" role="tablist" aria-label="Collections">
            {(Object.keys(LABEL) as HubTab[]).filter(allowed).map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} onClick={() => go(t)}>
                {LABEL[t]}
              </button>
            ))}
          </div>
        </div>
      )}
      {legacy ? (
        tab === 'plans' ? (
          <EMIs />
        ) : tab === 'payments' ? (
          <Payments />
        ) : tab === 'history' ? (
          <InstallmentHistory />
        ) : tab === 'reports' ? (
          <Reports />
        ) : (
          <InstallmentDashboardPage />
        )
      ) : (
        <Queues tab={tab} />
      )}
    </div>
  );
}

function Queues({ tab }: { tab: HubTab }) {
  const { emis, payments, customers, invoices, visits, loading, error, reload } = useShopData([
    'emis',
    'payments',
    'customers',
    'invoices',
    'visits',
  ]);
  const [query, setQuery] = useState('');
  const [method, setMethod] = useState<'all' | 'manual' | 'autopay'>('all');
  const [days, setDays] = useState(7);

  const rows = useMemo(() => {
    const byPlan = new Map<string, Payment[]>();
    for (const p of payments) byPlan.set(p.emi_id, [...(byPlan.get(p.emi_id) || []), p]);
    return emis.map((plan): Row => {
      const list = (byPlan.get(plan.id) || []).sort((a, b) => a.payment_number - b.payment_number);
      const status = planStatus(plan, list);
      return { plan, list, status, target: status.next };
    });
  }, [emis, payments]);

  const q = query.trim().toLowerCase();
  const mobileOf = (id: string) => customers.find((c) => c.id === id)?.mobile || '';
  const visible = rows.filter(
    (r) =>
      (method === 'all' || (method === 'autopay') === r.status.autopay) &&
      (!q ||
        `${r.plan.customer_name} ${r.plan.product_name} ${mobileOf(r.plan.customer_id)}`.toLowerCase().includes(q)),
  );
  const overdue = visible
    .filter((r) => r.status.overdue.count > 0)
    .sort((a, b) => b.status.overdue.days - a.status.overdue.days || b.status.overdue.amount - a.status.overdue.amount);
  const dueToday = visible.filter((r) => r.status.dueToday.length > 0 && !r.status.overdue.count);
  const upcoming = visible
    .filter((r) => {
      if (r.status.overdue.count || r.status.dueToday.length || !r.target) return false;
      const d = daysUntil(r.target.payment_date);
      return d !== null && d > 0 && d <= days;
    })
    .sort((a, b) => String(a.target!.payment_date).localeCompare(String(b.target!.payment_date)));
  const promises = openPromises(visits).filter(
    (v) => !q || `${v.customer_name} ${v.mobile || ''}`.toLowerCase().includes(q),
  );

  const todayKey = dayKey(new Date());
  const collectedToday = payments
    .filter((p) => p.status === 'Done' && receivedOn(p) === todayKey)
    .reduce((s, p) => s + Number(p.amount || 0), 0);
  const sum = (list: Row[], pick: (r: Row) => number) => list.reduce((s, r) => s + pick(r), 0);
  const counts: Partial<Record<HubTab, number>> = {
    overdue: overdue.length,
    today: dueToday.length,
    upcoming: upcoming.length,
    promises: promises.length,
  };
  const list = tab === 'overdue' ? overdue : tab === 'today' ? dueToday : upcoming;

  return (
    <main className="shop-page">
      <header className="shop-page-header">
        <div>
          <h1>{QUEUE_TITLE[tab] || 'Collections'}</h1>
          <p>{QUEUE_HINT[tab] || ''}</p>
        </div>
      </header>
      <div className="ui-figures mb-4">
        <Figure
          label={`Overdue, ${overdue.length} ${overdue.length === 1 ? 'plan' : 'plans'}`}
          value={money(sum(overdue, (r) => r.status.overdue.amount))}
          tone="bad"
        />
        <Figure
          label={`Due today, ${dueToday.length} ${dueToday.length === 1 ? 'plan' : 'plans'}`}
          value={money(sum(dueToday, (r) => r.status.dueToday.reduce((s, p) => s + Number(p.amount), 0)))}
          tone="warn"
        />
        <Figure
          label={`Next ${days} days, ${upcoming.length} ${upcoming.length === 1 ? 'plan' : 'plans'}`}
          value={money(sum(upcoming, (r) => Number(r.target?.amount || 0)))}
        />
        <Figure label="Collected today" value={money(collectedToday)} tone="good" />
      </div>
      <div className="flex flex-wrap gap-2 items-center mb-4">
        <label className="ui-search">
          <Search size={16} aria-hidden="true" />
          <input
            value={query}
            placeholder="Search name, mobile or product"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <select aria-label="Payment method" value={method} onChange={(e) => setMethod(e.target.value as any)}>
          <option value="all">Manual and AutoPay</option>
          <option value="manual">Manual collection only</option>
          <option value="autopay">AutoPay only</option>
        </select>
        {tab === 'upcoming' && (
          <select aria-label="How far ahead" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Next 7 days</option>
            <option value={15}>Next 15 days</option>
            <option value={30}>Next 30 days</option>
          </select>
        )}
        <span className="text-sm text-gray-500 ml-auto">
          {QUEUES.map((t) => `${LABEL[t]} ${counts[t] ?? 0}`).join(' · ')}
        </span>
      </div>
      {error && <p className="text-red-700 mb-3">{error}</p>}
      {loading && !emis.length ? (
        <Skeleton rows={6} />
      ) : tab === 'promises' ? (
        promises.length ? (
          <div className="ui-cards ui-cards-grid">
            {promises.map((v) => (
              <PromiseCard key={v.id} visit={v} />
            ))}
          </div>
        ) : (
          <EmptyState title="No open promises">
            Promises to pay recorded on visits show here until their date.
          </EmptyState>
        )
      ) : list.length ? (
        <div className="ui-cards ui-cards-grid">
          {list.map((r) => (
            <PlanCard
              key={r.plan.id}
              row={r}
              tab={tab}
              mobile={mobileOf(r.plan.customer_id)}
              invoiceNumber={invoices.find((i) => i.id === r.plan.invoice_id)?.number}
              emis={emis}
              onChanged={reload}
            />
          ))}
        </div>
      ) : (
        <EmptyState
          title={
            tab === 'overdue'
              ? 'Nothing overdue'
              : tab === 'today'
                ? 'Nothing due today'
                : `Nothing due in the next ${days} days`
          }
        >
          {q || method !== 'all' ? 'Clear the search or filter to see more.' : 'Good work.'}
        </EmptyState>
      )}
    </main>
  );
}

/** One plan in a work queue, with the actions a collector needs in one place. */
function PlanCard({
  row,
  tab,
  mobile,
  invoiceNumber,
  emis,
  onChanged,
}: {
  row: Row;
  tab: HubTab;
  mobile: string;
  invoiceNumber?: string;
  emis: EMI[];
  onChanged: () => Promise<unknown>;
}) {
  const { plan, list, status, target } = row;
  const openEntity = useUIStore((s) => s.openEntity);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<PaymentDialogState | null>(null);
  const [collect, setCollect] = useState<CollectState | null>(null);
  const [visit, setVisit] = useState(false);
  const late = target ? daysPastDue(target) : 0;
  const amount = tab === 'overdue' ? status.overdue.amount : Number(target?.amount || 0);
  const until = target ? daysUntil(target.payment_date) : null;

  async function pay(payment: Payment, mode: string, details = {}, fromDialog = false) {
    if (!confirmManualOnAutopay(plan, mode)) return;
    setBusy(true);
    try {
      await setPaymentStatus(payment, 'Done', mode, list, emis, details);
      await onChanged();
      toast(`${plan.customer_name}: EMI ${payment.payment_number} of ${money(payment.amount)} recorded · ${mode}`, {
        action: { label: 'Open plan', run: () => openEntity('plan', plan.id) },
      });
    } catch (e: any) {
      if (fromDialog) throw e;
      toast(e?.response?.data?.error || 'Could not record the payment', { tone: 'bad' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="ui-card">
      {dialog && (
        <PaymentDialog
          state={dialog}
          plan={plan}
          onClose={() => setDialog(null)}
          onSubmit={(mode, details) => pay(dialog.payment, mode, details, true)}
        />
      )}
      {collect && (
        <CollectDialog
          state={collect}
          payment={list.find((p) => p.id === collect.payment.id)}
          plan={plan}
          onClose={() => setCollect(null)}
          onChanged={async () => {
            await onChanged();
          }}
        />
      )}
      {visit && (
        <PlanVisitDialog
          customerId={plan.customer_id}
          emiId={plan.id}
          invoiceId={plan.invoice_id}
          onClose={() => setVisit(false)}
        />
      )}
      <div className="ui-card-top">
        <div className="ui-row-main">
          <strong>
            <EntityLink kind="customer" id={plan.customer_id}>
              {plan.customer_name}
            </EntityLink>
          </strong>
          <small>
            <EntityLink kind="plan" id={plan.id}>
              {plan.product_name}
            </EntityLink>
            {plan.invoice_id && (
              <>
                {' · '}
                <EntityLink kind="invoice" id={plan.invoice_id}>
                  {invoiceNumber || 'Invoice'}
                </EntityLink>
              </>
            )}
            {mobile ? ` · ${mobile}` : ''}
          </small>
          {target && (
            <small>
              EMI {target.payment_number} of {status.count} · due {formatDate(target.payment_date)}
              {status.overdue.count > 1 ? ` · ${status.overdue.count} installments late` : ''}
            </small>
          )}
          {status.lateFeesDue > 0 && (
            <small className="text-orange-700">Late fees due {money(status.lateFeesDue)}</small>
          )}
          {target?.pay_link?.status === 'created' && <small className="text-sky-700">Payment link sent</small>}
        </div>
        <div className="ui-row-end">
          <span className="ui-card-amount">{money(amount)}</span>
          {plan.subscription_status === 'Defaulted' ? (
            <Badge tone="bad">Defaulted</Badge>
          ) : late ? (
            <Badge tone="bad">{status.overdue.days}d late</Badge>
          ) : until === 0 ? (
            <Badge tone="warn">Today</Badge>
          ) : (
            <Badge tone="info">in {until}d</Badge>
          )}
          {status.autopay && <Badge tone="muted">AutoPay</Badge>}
        </div>
      </div>
      <div className="ui-actions">
        {target && (
          <MarkPaid
            busy={busy}
            onPick={(mode) => void pay(target, mode)}
            onDetails={() => setDialog({ kind: 'pay', payment: target })}
          />
        )}
        {mobile && (
          <a href={`tel:${mobile}`}>
            <Phone size={16} /> Call
          </a>
        )}
        <CustomerMessageActions message={installmentMessage(plan, list, target)} label="Remind" />
        <button onClick={() => setVisit(true)}>
          <CalendarPlus size={16} /> Visit
        </button>
        {target && (
          <ActionMenu label={`More for ${plan.customer_name}`}>
            <CollectMenuItems payment={target} onOpen={setCollect} />
            <button className="shop-secondary" onClick={() => openEntity('plan', plan.id)}>
              Open plan
            </button>
          </ActionMenu>
        )}
      </div>
    </div>
  );
}
