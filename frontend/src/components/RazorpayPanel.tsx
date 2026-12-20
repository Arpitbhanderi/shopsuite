import { useEffect, useState } from 'react';
import { Copy, ExternalLink, Link2, Pause, Play, RefreshCw, Repeat, XCircle } from 'lucide-react';
import type { Customer, EMI } from '../types/index';
import { AUTOPAY_STATUS, LIVE_AUTOPAY, razorpay, razorpayStatus, unixDate } from '../services/razorpay';
import { useAccess } from '../services/access';
import { CustomerMessageActions } from './CustomerMessageActions';
import { Field, Modal, errorText, money } from './ShopUI';
import { formatDate } from '../utils/index';

type Dialog = null | 'create' | 'link' | 'cancel';

// AutoPay (Razorpay subscription) for one installment plan: set it up, link an
// existing subscription, see its state, and pause, resume, cancel or refresh it.
export default function RazorpayPanel({
  plan,
  customer,
  onChanged,
}: {
  plan: EMI;
  customer?: Customer;
  onChanged: () => Promise<void> | void;
}) {
  const { staff } = useAccess();
  const canManage = !staff || ['owner', 'manager'].includes(staff.role);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void razorpayStatus().then((s) => live && setReady(s.configured));
    return () => {
      live = false;
    };
  }, []);
  const link = plan.razorpay?.subscription_id ? plan.razorpay : null;
  // Hidden until the AutoPay server has Razorpay keys, unless the plan is already linked.
  if (!ready && !link) return null;
  const status = link?.status ? AUTOPAY_STATUS[link.status] || { label: link.status, tone: 'bg-gray-200' } : null;

  async function act(action: 'sync' | 'pause' | 'resume' | 'unlink', confirmText?: string) {
    if (confirmText && !confirm(confirmText)) return;
    setBusy(action);
    setError('');
    setNotice('');
    try {
      const result = await razorpay(action, { emi_id: plan.id });
      if (action === 'sync')
        setNotice(
          result.applied?.length
            ? `Recorded ${result.applied.length} Razorpay charge${result.applied.length > 1 ? 's' : ''}.`
            : 'Up to date with Razorpay.',
        );
      await onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy('');
    }
  }

  const linkMessage = link?.short_url
    ? {
        phone: customer?.mobile,
        customer_id: plan.customer_id,
        customer_name: plan.customer_name,
        source: 'autopay',
        text: `Dear ${plan.customer_name}, please approve AutoPay for your ${plan.product_name} installments (${money(plan.emi_amount)} monthly): ${link.short_url}`,
      }
    : null;

  return (
    <section className="mx-6 mt-4 rounded-lg border border-sky-200 bg-sky-50/60 p-4" aria-label="Razorpay AutoPay">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold text-sky-900">
          <Repeat size={18} /> Razorpay AutoPay
          {link?.mode === 'test' && (
            <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">TEST MODE</span>
          )}
          {status && (
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${status.tone}`}>{status.label}</span>
          )}
        </h3>
        {link && (
          <div className="flex flex-wrap gap-2">
            <button className="shop-secondary" disabled={!!busy} onClick={() => void act('sync')}>
              <RefreshCw size={15} className={busy === 'sync' ? 'animate-spin' : ''} /> Refresh from Razorpay
            </button>
            {canManage && link.status === 'active' && (
              <button
                className="shop-secondary"
                disabled={!!busy}
                onClick={() => void act('pause', 'Pause AutoPay? Razorpay will not charge until you resume.')}
              >
                <Pause size={15} /> Pause
              </button>
            )}
            {canManage && link.status === 'paused' && (
              <button className="shop-secondary" disabled={!!busy} onClick={() => void act('resume')}>
                <Play size={15} /> Resume
              </button>
            )}
            {canManage && LIVE_AUTOPAY.includes(link.status || '') && (
              <button className="shop-secondary" disabled={!!busy} onClick={() => setDialog('cancel')}>
                <XCircle size={15} /> Cancel AutoPay
              </button>
            )}
          </div>
        )}
      </div>

      {link ? (
        <div className="mt-2 text-sm text-gray-700 space-y-1">
          <p>
            <strong>{link.paid_count || 0}</strong> of {link.total_count} charges done
            {link.first_installment
              ? ` · covers EMI ${link.first_installment}–${link.first_installment + (link.total_count || 1) - 1}`
              : ''}
            {LIVE_AUTOPAY.includes(link.status || '') && link.charge_at
              ? ` · next charge ${unixDate(link.charge_at)}`
              : ''}
          </p>
          <p className="text-xs text-gray-500">
            {link.subscription_id}
            {link.linked_by ? ` · set up by ${link.linked_by}` : ''}
            {link.last_event_at ? ` · last update from Razorpay ${formatDate(link.last_event_at)}` : ''}
            {link.synced_at && !link.last_event_at ? ` · refreshed ${formatDate(link.synced_at)}` : ''}
          </p>
          {link.status === 'created' && link.short_url && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span>Customer has not approved yet. Send them the approval link:</span>
              <button
                className="shop-secondary"
                onClick={() =>
                  void navigator.clipboard?.writeText(link.short_url!).then(() => setNotice('Link copied.'))
                }
              >
                <Copy size={15} /> Copy link
              </button>
              <a className="shop-secondary" href={link.short_url} target="_blank" rel="noreferrer">
                <ExternalLink size={15} /> Open
              </a>
              {linkMessage && <CustomerMessageActions message={linkMessage} label="SMS link" />}
            </div>
          )}
          {link.attention && (
            <p role="alert" className="rounded border border-red-200 bg-red-50 px-2 py-1 text-red-700">
              {link.attention}
            </p>
          )}
          {staff?.role === 'owner' && !LIVE_AUTOPAY.includes(link.status || '') && (
            <button
              className="text-xs text-gray-500 underline"
              disabled={!!busy}
              onClick={() =>
                void act(
                  'unlink',
                  'Unlink this plan from Razorpay? Nothing is cancelled in Razorpay; past charges stay recorded.',
                )
              }
            >
              Unlink from Razorpay
            </button>
          )}
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-gray-700">
          <span>Collect this plan automatically by UPI AutoPay or bank mandate.</span>
          {canManage && (
            <>
              <button className="shop-primary" onClick={() => setDialog('create')}>
                <Repeat size={15} /> Set up AutoPay
              </button>
              <button className="shop-secondary" onClick={() => setDialog('link')}>
                <Link2 size={15} /> Link existing subscription
              </button>
            </>
          )}
          {plan.razorpay?.previous_subscription_id && (
            <small className="text-gray-500">Previously linked to {plan.razorpay.previous_subscription_id}</small>
          )}
        </div>
      )}
      {notice && <p className="mt-2 text-sm text-green-700">{notice}</p>}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {dialog === 'create' && (
        <CreateDialog plan={plan} customer={customer} onClose={() => setDialog(null)} onDone={onChanged} />
      )}
      {dialog === 'link' && <LinkDialog plan={plan} onClose={() => setDialog(null)} onDone={onChanged} />}
      {dialog === 'cancel' && link && <CancelDialog plan={plan} onClose={() => setDialog(null)} onDone={onChanged} />}
    </section>
  );
}

/** The approval link for a new AutoPay subscription, ready to copy or send. */
export function AutoPayLinkDialog({
  link,
  onClose,
}: {
  link: { url: string; subscription_id: string; amount: number; count: number; customer_name: string; customer_id: string; product_name: string; phone?: string };
  onClose: () => void;
}) {
  return (
    <Modal title="Send the AutoPay link" onClose={onClose}>
      <p className="mb-3">
        Razorpay subscription <strong>{link.subscription_id}</strong> is ready: {link.count} charges of {money(link.amount)}.
        {' '}{link.customer_name} must open the link and approve the mandate. Nothing is charged before that.
      </p>
      <p className="mb-3 break-all rounded bg-gray-50 p-2 font-mono text-sm">{link.url}</p>
      <div className="flex flex-wrap gap-2">
        <button className="shop-secondary" onClick={() => void navigator.clipboard?.writeText(link.url)}>
          <Copy size={15} /> Copy link
        </button>
        <CustomerMessageActions
          label="SMS link to customer"
          message={{
            phone: link.phone,
            customer_id: link.customer_id,
            customer_name: link.customer_name,
            source: 'autopay',
            text: `Dear ${link.customer_name}, please approve AutoPay for your ${link.product_name} installments (${money(link.amount)} monthly): ${link.url}`,
          }}
        />
      </div>
      <footer className="shop-modal-footer">
        <button className="shop-primary" onClick={onClose}>
          Done
        </button>
      </footer>
    </Modal>
  );
}

function useAction(onDone: () => Promise<void> | void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run<T>(work: () => Promise<T>) {
    setBusy(true);
    setError('');
    try {
      const result = await work();
      await onDone();
      return result;
    } catch (e) {
      setError(errorText(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

function CreateDialog({
  plan,
  customer,
  onClose,
  onDone,
}: {
  plan: EMI;
  customer?: Customer;
  onClose: () => void;
  onDone: () => Promise<void> | void;
}) {
  const [preview, setPreview] = useState<any>(null);
  const [notify, setNotify] = useState(true);
  const [created, setCreated] = useState<any>(null);
  const { busy, error, setError, run } = useAction(onDone);
  useEffect(() => {
    razorpay('preview', { emi_id: plan.id }).then(
      (r) => setPreview(r.coverage),
      (e) => setError(errorText(e)),
    );
  }, [plan.id]);
  const cov = preview && !preview.error ? preview : null;
  return (
    <Modal title="Set up Razorpay AutoPay" onClose={() => !busy && onClose()}>
      {created ? (
        <>
          <p className="mb-3">
            Subscription <strong>{created.subscription.subscription_id}</strong> created. The customer must open the
            link and approve the mandate; until then nothing is charged.
          </p>
          <p className="mb-3 break-all rounded bg-gray-50 p-2 font-mono text-sm">{created.subscription.short_url}</p>
          <div className="flex flex-wrap gap-2">
            <button
              className="shop-secondary"
              onClick={() => void navigator.clipboard?.writeText(created.subscription.short_url)}
            >
              <Copy size={15} /> Copy link
            </button>
            <CustomerMessageActions
              label="SMS link to customer"
              message={{
                phone: customer?.mobile,
                customer_id: plan.customer_id,
                customer_name: plan.customer_name,
                source: 'autopay',
                text: `Dear ${plan.customer_name}, please approve AutoPay for your ${plan.product_name} installments (${money(created.coverage.amount)} monthly): ${created.subscription.short_url}`,
              }}
            />
          </div>
        </>
      ) : !preview && !error ? (
        <p>Checking the plan…</p>
      ) : preview?.error ? (
        <p role="alert" className="text-red-700">
          {preview.error}
        </p>
      ) : cov ? (
        <>
          <ul className="mb-3 list-disc pl-5 text-sm space-y-1">
            <li>
              Razorpay will charge <strong>{money(cov.amount)}</strong> every month, <strong>{cov.count}</strong> times
              (EMI {cov.first_installment}–{cov.last_installment}).
            </li>
            <li>
              {cov.start_at
                ? `First charge on ${formatDate(cov.first_due)}, the first unpaid due date.`
                : `The first due date (${formatDate(cov.first_due)}) has passed, so the first charge happens as soon as the customer approves.`}
            </li>
            {cov.left.length > 0 && (
              <li className="text-amber-800">
                {cov.left.map((l: any) => `EMI ${l.payment_number} (${money(l.amount)})`).join(', ')} has a different
                amount; collect it at the shop.
              </li>
            )}
            <li>Each charge is recorded on the plan automatically, marked “Mandate” and “by Razorpay”.</li>
          </ul>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            Razorpay also sends the approval link by SMS to {customer?.mobile || 'the customer (no mobile saved)'}
          </label>
        </>
      ) : null}
      {error && (
        <p role="alert" className="mt-3 text-red-700">
          {error}
        </p>
      )}
      <footer className="shop-modal-footer">
        <button className="shop-secondary" disabled={busy} onClick={onClose}>
          {created ? 'Done' : 'Cancel'}
        </button>
        {!created && (
          <button
            className="shop-primary"
            disabled={busy || !cov}
            onClick={() =>
              void run(() => razorpay('create', { emi_id: plan.id, notify })).then((r) => r && setCreated(r))
            }
          >
            {busy ? 'Creating…' : 'Create AutoPay subscription'}
          </button>
        )}
      </footer>
    </Modal>
  );
}

function LinkDialog({ plan, onClose, onDone }: { plan: EMI; onClose: () => void; onDone: () => Promise<void> | void }) {
  const [items, setItems] = useState<any[] | null>(null);
  const [subscriptionId, setSubscriptionId] = useState('');
  const [first, setFirst] = useState('');
  const [result, setResult] = useState<any>(null);
  const { busy, error, setError, run } = useAction(onDone);
  useEffect(() => {
    razorpay('list').then(
      (r) => setItems(r.items),
      (e) => setError(errorText(e)),
    );
  }, []);
  const chosen = items?.find((i) => i.subscription_id === subscriptionId);
  return (
    <Modal title="Link an existing Razorpay subscription" onClose={() => !busy && onClose()} wide>
      {result ? (
        <>
          <p className="mb-2">
            Linked. {result.applied.length} Razorpay charge{result.applied.length === 1 ? '' : 's'} recorded
            {result.applied.some((a: any) => a.matched) &&
              ` (${result.applied.filter((a: any) => a.matched).length} matched to installments already marked “Mandate”)`}
            .
          </p>
          {result.problems.map((p: string) => (
            <p key={p} role="alert" className="text-red-700 text-sm">
              {p}
            </p>
          ))}
        </>
      ) : (
        <>
          <p className="mb-3 text-sm text-gray-600">
            Choose the subscription for <strong>{plan.customer_name}</strong> · {plan.product_name} (
            {money(plan.emi_amount)} × {plan.total_emis}). Past Razorpay charges are recorded on the plan; installments
            you already marked “Mandate” are matched, not counted twice.
          </p>
          {!items && !error && <p>Loading subscriptions from Razorpay…</p>}
          {items && (
            <div className="shop-table-wrap mb-3 max-h-72 overflow-auto">
              <table className="shop-table">
                <thead>
                  <tr>
                    <th></th>
                    <th>Subscription</th>
                    <th>Amount</th>
                    <th>Charges</th>
                    <th>Status</th>
                    <th>Linked to</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.subscription_id} className={i.linked ? 'opacity-60' : ''}>
                      <td>
                        <input
                          type="radio"
                          name="subscription"
                          aria-label={`Choose ${i.subscription_id}`}
                          disabled={!!i.linked}
                          checked={subscriptionId === i.subscription_id}
                          onChange={() => setSubscriptionId(i.subscription_id)}
                        />
                      </td>
                      <td>
                        {i.subscription_id}
                        <small>
                          {[i.plan_name, i.notes?.customer, unixDate(i.created_at)].filter(Boolean).join(' · ')}
                        </small>
                      </td>
                      <td>{i.amount ? money(i.amount) : '—'}</td>
                      <td>
                        {i.paid_count}/{i.total_count}
                      </td>
                      <td>{AUTOPAY_STATUS[i.status]?.label || i.status}</td>
                      <td>{i.linked ? `${i.linked.customer_name} · ${i.linked.product_name}` : '—'}</td>
                    </tr>
                  ))}
                  {!items.length && (
                    <tr>
                      <td colSpan={6}>No subscriptions in this Razorpay account.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Subscription ID">
              <input
                value={subscriptionId}
                placeholder="sub_..."
                onChange={(e) => setSubscriptionId(e.target.value.trim())}
              />
            </Field>
            <Field
              label="First installment it pays"
              hint={`Leave empty to count back from the last installment${chosen ? ` (EMI ${Math.max(1, plan.total_emis - chosen.total_count + 1)})` : ''}.`}
            >
              <input
                type="number"
                min={1}
                max={plan.total_emis}
                value={first}
                onChange={(e) => setFirst(e.target.value)}
              />
            </Field>
          </div>
          {chosen?.amount && Math.abs(chosen.amount - plan.emi_amount) > 0.01 && (
            <p className="mt-2 text-sm text-amber-800">
              This subscription charges {money(chosen.amount)}, but the plan's installment is {money(plan.emi_amount)}.
            </p>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="mt-3 text-red-700">
          {error}
        </p>
      )}
      <footer className="shop-modal-footer">
        <button className="shop-secondary" disabled={busy} onClick={onClose}>
          {result ? 'Done' : 'Cancel'}
        </button>
        {!result && (
          <button
            className="shop-primary"
            disabled={busy || !/^sub_/.test(subscriptionId)}
            onClick={() =>
              void run(() =>
                razorpay('link', {
                  emi_id: plan.id,
                  subscription_id: subscriptionId,
                  ...(first ? { first_installment: Number(first) } : {}),
                }),
              ).then((r) => r && setResult(r))
            }
          >
            {busy ? 'Linking…' : 'Link and record past charges'}
          </button>
        )}
      </footer>
    </Modal>
  );
}

function CancelDialog({
  plan,
  onClose,
  onDone,
}: {
  plan: EMI;
  onClose: () => void;
  onDone: () => Promise<void> | void;
}) {
  const [atEnd, setAtEnd] = useState(false);
  const { busy, error, run } = useAction(onDone);
  return (
    <Modal title="Cancel AutoPay" onClose={() => !busy && onClose()}>
      <p className="mb-3">
        Razorpay will stop charging {plan.customer_name}. Charges already made stay recorded. This cannot be undone; a
        new AutoPay needs the customer's approval again.
      </p>
      <label className="flex items-center gap-2 mb-2">
        <input type="radio" checked={!atEnd} onChange={() => setAtEnd(false)} /> Cancel now
      </label>
      <label className="flex items-center gap-2">
        <input type="radio" checked={atEnd} onChange={() => setAtEnd(true)} /> After the current billing cycle
      </label>
      {error && (
        <p role="alert" className="mt-3 text-red-700">
          {error}
        </p>
      )}
      <footer className="shop-modal-footer">
        <button className="shop-secondary" disabled={busy} onClick={onClose}>
          Keep AutoPay
        </button>
        <button
          className="shop-danger"
          disabled={busy}
          onClick={() =>
            void run(() => razorpay('cancel', { emi_id: plan.id, at_cycle_end: atEnd })).then((r) => r && onClose())
          }
        >
          {busy ? 'Cancelling…' : 'Cancel AutoPay'}
        </button>
      </footer>
    </Modal>
  );
}
