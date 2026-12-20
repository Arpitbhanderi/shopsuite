import { useMemo, useState } from 'react';
import { CalendarPlus, MapPin, Phone } from 'lucide-react';
import type { EMI, Payment } from '../../types/index';
import api from '../../services/api';
import { setPaymentStatus } from '../../services/paymentActions';
import { useShopData, reloadShopData, type CustomerVisit } from '../../data/shopData';
import { COLLECTING, VISIT_OUTCOMES, VISIT_PURPOSES, visitWhen } from '../../domain/visits';
import { daysPastDue } from '../../domain/installments';
import { Field, Modal, errorText, money, today } from '../../components/ShopUI';
import { PAYMENT_MODES } from '../../components/MarkPaid';
import { formatDate } from '../../utils/index';
import { Badge, EmptyState, EntityLink, Skeleton, toast, type Tone } from '../../ui';
import { confirmManualOnAutopay } from '../records/InstallmentSchedule';
import { useUIStore } from '../../store/index';

const addDays = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Plan a visit for a customer, optionally for one installment plan. */
export function PlanVisitDialog({
  customerId,
  emiId,
  invoiceId,
  purpose: initialPurpose,
  onClose,
}: {
  customerId?: string;
  emiId?: string;
  invoiceId?: string;
  purpose?: string;
  onClose: (saved?: CustomerVisit) => void;
}) {
  const { customers, emis } = useShopData(['customers', 'emis']);
  const [customer, setCustomer] = useState(customerId || '');
  const [plan, setPlan] = useState(emiId || '');
  const [purpose, setPurpose] = useState(initialPurpose || 'EMI collection');
  const [date, setDate] = useState(addDays(1));
  const [assigned, setAssigned] = useState('');
  const [notes, setNotes] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const plans = emis.filter((e) => e.customer_id === customer && e.subscription_status !== 'Completed');
  const matches = query.trim()
    ? customers
        .filter((c) => `${c.name} ${c.mobile}`.toLowerCase().includes(query.trim().toLowerCase()))
        .slice(0, 8)
    : [];
  const picked = customers.find((c) => c.id === customer);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/visits', {
        customer_id: customer,
        emi_id: plan,
        invoice_id: invoiceId || '',
        purpose,
        planned_date: date,
        assigned_to: assigned,
        notes,
      });
      await reloadShopData(['visits']);
      toast(`Visit planned for ${formatDate(date)}`);
      onClose(data);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Plan a visit" onClose={() => !busy && onClose()}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {customerId ? (
          <p className="sm:col-span-2 text-sm text-gray-600">
            {picked?.name || 'Customer'} {picked?.mobile ? `· ${picked.mobile}` : ''}
            {picked?.address ? ` · ${picked.address}` : ''}
          </p>
        ) : (
          <Field label="Customer">
            {picked ? (
              <div className="flex items-center gap-2">
                <strong className="flex-1">{picked.name}</strong>
                <button className="shop-secondary" onClick={() => (setCustomer(''), setPlan(''))}>
                  Change
                </button>
              </div>
            ) : (
              <>
                <input value={query} placeholder="Name or mobile" onChange={(e) => setQuery(e.target.value)} />
                {matches.length > 0 && (
                  <div className="ui-rows">
                    {matches.map((c) => (
                      <button key={c.id} className="ui-row text-left" onClick={() => (setCustomer(c.id), setQuery(''))}>
                        <span className="ui-row-main">
                          <strong>{c.name}</strong>
                          <small>{c.mobile}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </Field>
        )}
        <Field label="Visit for">
          <select value={purpose} onChange={(e) => setPurpose(e.target.value)}>
            {VISIT_PURPOSES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
        {plans.length > 0 && !emiId && (
          <Field label="Installment plan">
            <select value={plan} onChange={(e) => setPlan(e.target.value)}>
              <option value="">Not for a plan</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.product_name} · {money(p.emi_amount)} a month
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Visit date">
          <input type="date" min={today()} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Who will go (optional)">
          <input maxLength={100} value={assigned} onChange={(e) => setAssigned(e.target.value)} />
        </Field>
        <Field label="Note (optional)">
          <input
            maxLength={500}
            value={notes}
            placeholder="For example: call before going"
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-red-700">
          {error}
        </p>
      )}
      <footer className="shop-modal-footer">
        <button className="shop-secondary" disabled={busy} onClick={() => onClose()}>
          Cancel
        </button>
        <button className="shop-primary" disabled={busy || !customer || !date} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Plan visit'}
        </button>
      </footer>
    </Modal>
  );
}

/** Record what happened on a visit. Collected money can mark installments paid in the same step. */
export function VisitOutcomeDialog({ visit, onClose }: { visit: CustomerVisit; onClose: () => void }) {
  const { emis, payments } = useShopData(['emis', 'payments']);
  const [outcome, setOutcome] = useState('');
  const [mode, setMode] = useState('Cash');
  const [amountText, setAmountText] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [promise, setPromise] = useState('');
  const [promiseAmount, setPromiseAmount] = useState('');
  const [next, setNext] = useState('');
  const [notes, setNotes] = useState(visit.notes || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Unpaid installments of this customer's plans, the visit's plan first, oldest due first.
  const plans = emis.filter((e) => e.customer_id === visit.customer_id);
  const unpaid = payments
    .filter((p) => p.status === 'Remaining' && plans.some((e) => e.id === p.emi_id))
    .sort(
      (a, b) =>
        Number(b.emi_id === visit.emi_id) - Number(a.emi_id === visit.emi_id) ||
        String(a.payment_date).localeCompare(String(b.payment_date)),
    )
    .slice(0, 12);
  const pickedTotal = unpaid.filter((p) => picked.includes(p.id)).reduce((s, p) => s + Number(p.amount || 0), 0);
  const collecting = COLLECTING.includes(outcome);
  const amount = amountText === '' ? pickedTotal : Number(amountText) || 0;
  const needsPromise = outcome === 'Promised to pay';
  const invalid =
    !outcome || (collecting && amount <= 0) || (needsPromise && !promise) || (!!promise && promise < today());

  async function save() {
    const chosen = unpaid.filter((p) => picked.includes(p.id));
    for (const plan of new Set(chosen.map((p) => p.emi_id))) {
      if (!confirmManualOnAutopay(plans.find((e) => e.id === plan), mode)) return;
    }
    setBusy(true);
    setError('');
    const paid: string[] = [];
    try {
      for (const p of chosen) {
        const planPayments = payments.filter((x) => x.emi_id === p.emi_id);
        await setPaymentStatus(p as Payment, 'Done', mode, planPayments, emis as EMI[], {
          received_at: today(),
          notes: `Collected on visit${visit.assigned_to ? ' by ' + visit.assigned_to : ''}`,
        });
        paid.push(p.id);
      }
      await api.put(`/visits/${visit.id}`, {
        action: 'done',
        outcome,
        amount_collected: collecting ? amount : 0,
        mode,
        promise_date: promise,
        promise_amount: Number(promiseAmount) || 0,
        next_visit_date: next,
        payment_ids: paid,
        notes,
      });
      await reloadShopData(['visits', 'payments', 'emis']);
      toast(
        collecting
          ? `${money(amount)} collected from ${visit.customer_name}${paid.length ? ` · ${paid.length} EMI marked paid` : ''}`
          : `Visit recorded: ${outcome}`,
      );
      onClose();
    } catch (e) {
      if (paid.length) await reloadShopData(['payments', 'emis']);
      setError(
        paid.length
          ? `${paid.length} installment(s) were marked paid, but the visit was not saved: ${errorText(e)}`
          : errorText(e),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Visit to ${visit.customer_name}`} onClose={() => !busy && onClose()}>
      <p className="mb-3 text-sm text-gray-600">
        {visit.purpose} · planned {formatDate(visit.planned_date)}
        {visit.assigned_to ? ` · ${visit.assigned_to}` : ''}
      </p>
      <div className="ui-actions mb-3" role="radiogroup" aria-label="What happened">
        {VISIT_OUTCOMES.map((o) => (
          <button
            key={o}
            role="radio"
            aria-checked={outcome === o}
            className={outcome === o ? 'shop-primary' : 'shop-secondary'}
            onClick={() => setOutcome(o)}
          >
            {o}
          </button>
        ))}
      </div>
      {collecting && (
        <>
          {unpaid.length > 0 && (
            <fieldset className="mb-3">
              <legend className="text-sm font-semibold mb-1">Mark these installments paid</legend>
              <div className="ui-rows">
                {unpaid.map((p) => {
                  const plan = plans.find((e) => e.id === p.emi_id);
                  const late = daysPastDue(p);
                  return (
                    <label key={p.id} className="ui-row cursor-pointer">
                      <input
                        type="checkbox"
                        checked={picked.includes(p.id)}
                        onChange={(e) =>
                          setPicked(e.target.checked ? [...picked, p.id] : picked.filter((id) => id !== p.id))
                        }
                      />
                      <span className="ui-row-main">
                        <strong>
                          EMI {p.payment_number} · {money(p.amount)}
                        </strong>
                        <small>
                          {plan?.product_name} · due {formatDate(p.payment_date)}
                        </small>
                      </span>
                      {late > 0 && <Badge tone="bad">{late}d late</Badge>}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Amount collected" hint={picked.length ? `Ticked installments: ${money(pickedTotal)}` : undefined}>
              <input
                inputMode="decimal"
                value={amountText === '' && pickedTotal ? String(pickedTotal) : amountText}
                placeholder="0"
                onChange={(e) => setAmountText(e.target.value.replace(/[^\d.]/g, ''))}
              />
            </Field>
            <Field label="Paid by">
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                {[...PAYMENT_MODES.filter((m) => m !== 'Mandate'), 'Cheque', 'Bank transfer'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
          </div>
        </>
      )}
      {(needsPromise || outcome === 'Partly collected') && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
          <Field label={needsPromise ? 'Promised to pay on' : 'Rest promised on (optional)'}>
            <input type="date" min={today()} value={promise} onChange={(e) => setPromise(e.target.value)} />
          </Field>
          <Field label="Promised amount (optional)">
            <input
              inputMode="decimal"
              value={promiseAmount}
              onChange={(e) => setPromiseAmount(e.target.value.replace(/[^\d.]/g, ''))}
            />
          </Field>
        </div>
      )}
      {outcome && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
          <Field label="Next visit (optional)">
            <input type="date" min={today()} value={next} onChange={(e) => setNext(e.target.value)} />
          </Field>
          <Field label="Note">
            <input maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-red-700">
          {error}
        </p>
      )}
      <footer className="shop-modal-footer">
        <button className="shop-secondary" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button className="shop-primary" disabled={busy || invalid} onClick={() => void save()}>
          {busy ? 'Saving…' : collecting ? `Save · ${money(amount)} collected` : 'Save visit'}
        </button>
      </footer>
    </Modal>
  );
}

const WHEN_TONE: Record<string, Tone> = { overdue: 'bad', today: 'warn', upcoming: 'info', closed: 'muted' };
export function visitBadge(v: CustomerVisit) {
  const when = visitWhen(v);
  if (v.status === 'Cancelled') return <Badge tone="muted">Cancelled</Badge>;
  if (v.status === 'Done')
    return <Badge tone={COLLECTING.includes(v.outcome || '') ? 'good' : v.outcome === 'Promised to pay' ? 'warn' : 'muted'}>{v.outcome}</Badge>;
  return <Badge tone={WHEN_TONE[when]}>{when === 'overdue' ? 'Missed' : when === 'today' ? 'Today' : 'Planned'}</Badge>;
}

/** One visit as a card: who, why, when, what happened and the next action. */
export function VisitCard({ visit, showCustomer = true }: { visit: CustomerVisit; showCustomer?: boolean }) {
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const { mobile, address } = visit;
  async function act(action: 'cancel' | 'reopen') {
    const reason = action === 'cancel' ? prompt('Why is this visit cancelled? (optional)') : '';
    if (reason === null) return;
    setBusy(true);
    try {
      await api.put(`/visits/${visit.id}`, { action, reason });
      await reloadShopData(['visits']);
      toast(action === 'cancel' ? 'Visit cancelled' : 'Visit reopened', { tone: action === 'cancel' ? 'warn' : 'good' });
    } catch (e) {
      toast(errorText(e), { tone: 'bad' });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="ui-card">
      {recording && <VisitOutcomeDialog visit={visit} onClose={() => setRecording(false)} />}
      <div className="ui-card-top">
        <div className="ui-row-main">
          <strong>
            {showCustomer ? (
              <EntityLink kind="customer" id={visit.customer_id}>
                {visit.customer_name}
              </EntityLink>
            ) : (
              visit.purpose
            )}
          </strong>
          <small>
            {showCustomer ? `${visit.purpose} · ` : ''}
            {formatDate(visit.planned_date)}
            {visit.assigned_to ? ` · ${visit.assigned_to}` : ''}
            {visit.emi_id ? (
              <>
                {' · '}
                <EntityLink kind="plan" id={visit.emi_id}>
                  plan
                </EntityLink>
              </>
            ) : null}
          </small>
          {address && showCustomer && (
            <small className="flex items-center gap-1">
              <MapPin size={12} /> {address}
            </small>
          )}
          {visit.status === 'Done' && (
            <small>
              {visit.amount_collected ? `Collected ${money(visit.amount_collected)} · ` : ''}
              {visit.promise_date ? `Promised ${formatDate(visit.promise_date)}${visit.promise_amount ? ' · ' + money(visit.promise_amount) : ''} · ` : ''}
              {visit.done_by ? `by ${visit.done_by}` : ''}
            </small>
          )}
          {visit.notes && <small className="italic">{visit.notes}</small>}
        </div>
        {visitBadge(visit)}
      </div>
      <div className="ui-actions">
        {visit.status === 'Planned' ? (
          <>
            <button className="ui-primary-action" disabled={busy} onClick={() => setRecording(true)}>
              Record outcome
            </button>
            {mobile && showCustomer && (
              <a href={`tel:${mobile}`}>
                <Phone size={16} /> Call
              </a>
            )}
            <button disabled={busy} onClick={() => void act('cancel')}>
              Cancel visit
            </button>
          </>
        ) : (
          <button disabled={busy} onClick={() => void act('reopen')}>
            Reopen
          </button>
        )}
      </div>
    </div>
  );
}

/** A promise to pay made on a visit, with how it stands today. */
export function PromiseCard({ visit: v }: { visit: CustomerVisit }) {
  const todayKey = today();
  const date = String(v.promise_date);
  const state = date < todayKey ? ['bad', 'Broken'] : date === todayKey ? ['warn', 'Due today'] : ['info', 'Waiting'];
  return (
    <div className="ui-card">
      <div className="ui-card-top">
        <div className="ui-row-main">
          <strong>
            <EntityLink kind="customer" id={v.customer_id}>
              {v.customer_name}
            </EntityLink>
          </strong>
          <small>
            Promised {formatDate(v.promise_date)}
            {v.promise_amount ? ` · ${money(v.promise_amount)}` : ''} · said on visit {formatDate(v.planned_date)}
          </small>
          {v.notes && <small className="italic">{v.notes}</small>}
        </div>
        <Badge tone={state[0] as Tone}>{state[1]}</Badge>
      </div>
      <div className="ui-actions">
        {v.mobile && (
          <a href={`tel:${v.mobile}`}>
            <Phone size={16} /> Call
          </a>
        )}
        {v.emi_id && <button onClick={() => useUIStore.getState().openEntity('plan', v.emi_id!)}>Open plan</button>}
      </div>
    </div>
  );
}

/** A customer's (or one plan's) visits with a button to plan another. */
export default function VisitList({ customerId, emiId }: { customerId: string; emiId?: string }) {
  const { visits, loading } = useShopData(['visits']);
  const [planning, setPlanning] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const list = useMemo(
    () =>
      visits
        .filter((v) => v.customer_id === customerId && (!emiId || v.emi_id === emiId))
        .sort(
          (a, b) =>
            Number(a.status !== 'Planned') - Number(b.status !== 'Planned') ||
            (a.status === 'Planned'
              ? a.planned_date.localeCompare(b.planned_date)
              : String(b.done_at || b.planned_date).localeCompare(String(a.done_at || a.planned_date))),
        ),
    [visits, customerId, emiId],
  );
  const shown = showAll ? list : list.slice(0, 3);
  return (
    <section className="ui-section">
      {planning && <PlanVisitDialog customerId={customerId} emiId={emiId} onClose={() => setPlanning(false)} />}
      <h3>
        Visits {list.length ? `(${list.length})` : ''}
        <button className="shop-secondary ui-section-action" onClick={() => setPlanning(true)}>
          <CalendarPlus size={16} /> Plan visit
        </button>
      </h3>
      {loading && !visits.length ? (
        <Skeleton rows={2} />
      ) : list.length ? (
        <div className="ui-cards">
          {shown.map((v) => (
            <VisitCard key={v.id} visit={v} showCustomer={false} />
          ))}
          {list.length > 3 && (
            <button className="shop-secondary justify-self-start" onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Show fewer' : `Show all ${list.length} visits`}
            </button>
          )}
        </div>
      ) : (
        <EmptyState title="No visits yet">Plan one to collect a payment, deliver or install at the customer's place.</EmptyState>
      )}
    </section>
  );
}
