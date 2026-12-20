import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, Circle, Copy, Loader2, XCircle } from 'lucide-react';
import type { Customer, Invoice } from '../../types/index';
import api, { documentAPI } from '../../services/api';
import { razorpay, unixDate } from '../../services/razorpay';
import { CustomerMessageActions } from '../../components/CustomerMessageActions';
import { Modal, errorText, money } from '../../components/ShopUI';
import { reloadShopData } from '../../data/shopData';
import { formatDate } from '../../utils/index';
import { toast } from '../../ui';

/** A random plan id (UUID v4), also where crypto.randomUUID is unavailable. */
const newId = () =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
        (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16),
      );

type Step = 'done' | 'working' | 'failed' | 'waiting';
function StepRow({ state, title, children }: { state: Step; title: ReactNode; children?: ReactNode }) {
  const icon =
    state === 'done' ? (
      <CheckCircle2 size={22} className="text-green-600" />
    ) : state === 'working' ? (
      <Loader2 size={22} className="text-blue-600 animate-spin" />
    ) : state === 'failed' ? (
      <XCircle size={22} className="text-rose-600" />
    ) : (
      <Circle size={22} className="text-gray-300" />
    );
  return (
    <li className="ui-step">
      <span className="ui-step-icon">{icon}</span>
      <div className="ui-step-body">
        <strong>{title}</strong>
        {children}
      </div>
    </li>
  );
}

type Stage = 'checking' | 'review' | 'creating' | 'created' | 'saving' | 'linking' | 'done';

/**
 * Razorpay first, bill last. For a new installment bill on AutoPay:
 * 1. check the bill and work out its installments (nothing saved);
 * 2. create the Razorpay subscription for the plan id the bill will use;
 * 3. save the bill; 4. attach the subscription to its plan.
 * Going back before the bill is saved cancels the subscription in Razorpay.
 */
export default function RazorpayCheckout({
  data,
  customer,
  onBack,
  onSaved,
  onClose,
  onOpenInvoice,
}: {
  /** The bill as the editor would save it. */
  data: any;
  customer?: Customer;
  /** Back to the editor; nothing was saved. */
  onBack: () => void;
  /** The bill was saved (AutoPay may still be attaching). */
  onSaved: (invoice: Invoice) => void;
  onClose: () => void;
  onOpenInvoice: (invoice: Invoice) => void;
}) {
  const planId = useRef(newId()).current;
  const [stage, setStage] = useState<Stage>('checking');
  const [error, setError] = useState('');
  const [bill, setBill] = useState<{ invoice: Invoice; plan: any; payments: any[] } | null>(null);
  const [notify, setNotify] = useState(data.installment_autopay_notify !== false);
  const [created, setCreated] = useState<{ subscription: any; coverage: any } | null>(null);
  const [saved, setSaved] = useState<Invoice | null>(null);
  const body = { ...data, installment_plan_id: planId };

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api
      .post('/invoices/check', body)
      .then((r) => {
        setBill(r.data);
        setStage('review');
      })
      .catch((e) => {
        setError(errorText(e));
        setStage('review');
      });
  }, []);

  async function create() {
    if (!bill) return;
    setStage('creating');
    setError('');
    try {
      const result = await razorpay('prepare', {
        emi_id: planId,
        notify,
        draft: {
          customer_id: bill.invoice.customer_id,
          customer_name: bill.invoice.customer_name,
          product_name: bill.plan?.product_name,
          payments: bill.payments.map((p) => ({
            payment_number: p.payment_number,
            amount: p.amount,
            payment_date: p.payment_date,
          })),
        },
      });
      setCreated(result);
      setStage('created');
    } catch (e) {
      setError(errorText(e));
      setStage('review');
    }
  }
  async function save() {
    setStage('saving');
    setError('');
    let savedNow: Invoice | null = null;
    try {
      const r = await documentAPI.createInvoice(body);
      savedNow = r.data;
      setSaved(r.data);
      onSaved(r.data);
      if (r.data.installment_plan_id !== planId) {
        // Should not happen: the plan id was taken. Cancel this subscription; AutoPay can be set up from the invoice.
        await razorpay('discard', { emi_id: planId, subscription_id: created!.subscription.subscription_id }).catch(
          () => null,
        );
        throw new Error(
          'The bill was saved, but AutoPay could not be linked. Open the invoice and use Set up AutoPay.',
        );
      }
      await link(r.data);
    } catch (e) {
      setError(errorText(e));
      setStage(savedNow ? 'linking' : 'created');
    }
  }
  async function link(invoice: Invoice | null = saved) {
    if (!invoice || !created) return;
    setStage('linking');
    setError('');
    try {
      await razorpay('attach', { emi_id: planId, subscription_id: created.subscription.subscription_id });
      await reloadShopData(['invoices', 'emis', 'payments']);
      setStage('done');
      toast(`${invoice.number} saved with Razorpay AutoPay`);
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function back() {
    if (created && !saved) {
      if (!confirm('Go back to the bill? The Razorpay AutoPay made for it will be cancelled.')) return;
      setStage('creating');
      try {
        await razorpay('discard', { emi_id: planId, subscription_id: created.subscription.subscription_id });
      } catch (e) {
        setError(
          `Could not cancel the AutoPay in Razorpay: ${errorText(e)}. Cancel ${created.subscription.subscription_id} in the Razorpay dashboard.`,
        );
        setStage('created');
        return;
      }
    }
    onBack();
  }
  function close() {
    if (['checking', 'creating', 'saving'].includes(stage)) return;
    if (saved) {
      if (
        stage !== 'done' &&
        !confirm(
          'The bill is saved but AutoPay is not linked to it yet. Close anyway? You can link it from the invoice.',
        )
      )
        return;
      onClose();
    } else void back();
  }

  const inv = saved || bill?.invoice;
  const sub = created?.subscription;
  const cov = created?.coverage;
  const name = inv?.customer_name || customer?.name || 'Customer';
  const firstDue = bill?.payments[0]?.payment_date;
  const busy = ['checking', 'creating', 'saving'].includes(stage);
  return (
    <Modal title={stage === 'done' ? `${inv?.number} saved with AutoPay` : 'Razorpay AutoPay'} onClose={close} wide>
      <ol className="ui-steps">
        <StepRow
          state={stage === 'checking' ? 'working' : bill ? 'done' : 'failed'}
          title={
            bill
              ? `Bill ${bill.invoice.number} checked · ${money(bill.invoice.total)}`
              : stage === 'checking'
                ? 'Checking the bill…'
                : 'The bill needs a change'
          }
        >
          {bill && (
            <small>
              {name}
              {Number(bill.invoice.paid_amount) > 0 ? ` · down payment ${money(bill.invoice.paid_amount)}` : ''} ·{' '}
              {bill.payments.length} installments of {money(bill.plan?.emi_amount)} from {formatDate(firstDue)}
              {bill.payments[0] && Number(bill.payments[0].amount) !== Number(bill.plan?.emi_amount)
                ? ` (first ${money(bill.payments[0].amount)})`
                : ''}
            </small>
          )}
        </StepRow>
        <StepRow
          state={sub ? 'done' : stage === 'creating' ? 'working' : error && bill && !sub ? 'failed' : 'waiting'}
          title={
            sub
              ? 'AutoPay created in Razorpay'
              : stage === 'creating'
                ? 'Creating AutoPay in Razorpay…'
                : 'Create AutoPay in Razorpay'
          }
        >
          {sub ? (
            <>
              <div className="ui-kv">
                <div>
                  <span>Monthly charge</span>
                  <strong>{money(cov.amount)}</strong>
                </div>
                <div>
                  <span>Charges</span>
                  <strong>
                    {cov.count} · EMI {cov.first_installment}–{cov.last_installment}
                  </strong>
                </div>
                <div>
                  <span>First charge</span>
                  <strong>{cov.start_at ? unixDate(cov.start_at) : 'When the customer approves'}</strong>
                </div>
                {cov.addon > 0 && (
                  <div>
                    <span>Extra on first charge</span>
                    <strong>{money(cov.addon)}</strong>
                  </div>
                )}
                <div>
                  <span>Subscription</span>
                  <strong className="font-mono text-xs">{sub.subscription_id}</strong>
                </div>
              </div>
              {cov.left?.length > 0 && (
                <small className="text-amber-700">
                  Not on AutoPay, collect by hand:{' '}
                  {cov.left.map((p: any) => `EMI ${p.payment_number} (${money(p.amount)})`).join(', ')}
                </small>
              )}
            </>
          ) : (
            bill && (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={notify} disabled={busy} onChange={(e) => setNotify(e.target.checked)} />
                Razorpay also sends the approval link to {customer?.mobile || 'the customer'} by SMS
              </label>
            )
          )}
        </StepRow>
        <StepRow
          state={saved ? 'done' : stage === 'saving' ? 'working' : 'waiting'}
          title={saved ? `Bill ${saved.number} saved` : stage === 'saving' ? 'Saving the bill…' : 'Save the bill'}
        >
          {!saved && <small>The bill is saved only after AutoPay is created.</small>}
        </StepRow>
        <StepRow
          state={stage === 'done' ? 'done' : stage === 'linking' ? (error ? 'failed' : 'working') : 'waiting'}
          title={stage === 'done' ? `AutoPay linked · send ${name} the approval link` : 'Customer approves the mandate'}
        >
          {sub?.short_url ? (
            <>
              <small>Nothing is charged until the customer opens the link and approves.</small>
              <p className="ui-link-box">{sub.short_url}</p>
              <div className="ui-actions">
                <button
                  className="shop-secondary"
                  onClick={() => void navigator.clipboard?.writeText(sub.short_url).then(() => toast('Link copied'))}
                >
                  <Copy size={15} /> Copy link
                </button>
                {saved && (
                  <CustomerMessageActions
                    label="SMS link"
                    message={{
                      phone: customer?.mobile || inv?.customer_mobile,
                      customer_id: inv?.customer_id,
                      customer_name: name,
                      source: 'autopay',
                      text: `Dear ${name}, please approve AutoPay for your ${bill?.plan?.product_name || 'installment'} payments (${money(cov.amount)} monthly): ${sub.short_url}`,
                    }}
                  />
                )}
              </div>
            </>
          ) : (
            <small>The approval link appears here.</small>
          )}
        </StepRow>
      </ol>
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      )}
      <footer className="shop-modal-footer">
        {stage === 'done' ? (
          <>
            <button className="shop-secondary" onClick={() => onOpenInvoice(saved!)}>
              Open invoice
            </button>
            <button className="shop-primary" onClick={onClose}>
              Done
            </button>
          </>
        ) : saved ? (
          <>
            <button className="shop-secondary" onClick={onClose}>
              Close
            </button>
            <button className="shop-primary" onClick={() => void link()}>
              Link AutoPay again
            </button>
          </>
        ) : (
          <>
            <button className="shop-secondary" disabled={busy} onClick={() => void back()}>
              ← Back to bill
            </button>
            {sub ? (
              <button className="shop-primary" disabled={busy} onClick={() => void save()}>
                {stage === 'saving' ? 'Saving…' : 'Save bill'}
              </button>
            ) : (
              <button className="shop-primary" disabled={busy || !bill} onClick={() => void create()}>
                {stage === 'creating' ? 'Creating…' : 'Create AutoPay in Razorpay'}
              </button>
            )}
          </>
        )}
      </footer>
    </Modal>
  );
}
