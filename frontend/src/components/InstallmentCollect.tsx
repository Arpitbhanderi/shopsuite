import { useEffect, useState } from 'react';
import { AlertTriangle, Copy, IndianRupee, Link2, RefreshCw, XCircle } from 'lucide-react';
import type { Customer, EMI, Payment } from '../types/index';
import { paymentAPI } from '../services/api';
import { razorpay, razorpayStatus } from '../services/razorpay';
import { useAccess } from '../services/access';
import { CustomerMessageActions } from './CustomerMessageActions';
import { Field, Modal, errorText, money, today } from './ShopUI';
import { formatDate } from '../utils/index';

// Late fees and Razorpay payment links for one installment.

export type CollectKind = 'late_fee' | 'paylink';
export interface CollectState {
  kind: CollectKind;
  payment: Payment;
}

const FEE_MODES = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque'];
const AUTOPAY_CHARGES = ['created', 'authenticated', 'active'];

function useRazorpayReady() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void razorpayStatus().then((s) => live && setReady(s.configured));
    return () => {
      live = false;
    };
  }, []);
  return ready;
}

function useManager() {
  const { staff } = useAccess();
  return !staff || ['owner', 'manager'].includes(staff.role);
}

/** Menu entries for an installment's three-dot menu. */
export function CollectMenuItems({ payment, onOpen }: { payment: Payment; onOpen: (s: CollectState) => void }) {
  const ready = useRazorpayReady();
  const feeDue = payment.late_fee_status === 'due' && !payment.late_fee_autopay?.addon_id;
  return (
    <>
      <button className="shop-secondary" onClick={() => onOpen({ kind: 'late_fee', payment })}>
        <IndianRupee size={16} /> {payment.late_fee_status ? 'Late fee…' : 'Add late fee…'}
      </button>
      {ready && (payment.status === 'Remaining' || feeDue || payment.pay_link?.status === 'created') && (
        <button className="shop-secondary" onClick={() => onOpen({ kind: 'paylink', payment })}>
          <Link2 size={16} /> {payment.pay_link?.status === 'created' ? 'Payment link…' : 'Send payment link…'}
        </button>
      )}
    </>
  );
}

/** Short lines under an installment: its late fee and payment link. */
export function CollectInfo({ payment }: { payment: Payment }) {
  const fee = Number(payment.late_fee) || 0;
  const link = payment.pay_link;
  return (
    <>
      {payment.late_fee_status === 'due' && (
        <p className="text-xs font-medium text-orange-700" data-late-fee>
          Late fee {money(fee)} due{payment.late_fee_autopay?.addon_id ? ' · on next AutoPay charge' : ''}
        </p>
      )}
      {payment.late_fee_status === 'paid' && (
        <p className="text-xs text-green-700" data-late-fee>
          Late fee {money(fee)} received {formatDate(payment.late_fee_paid_at)}
          {payment.late_fee_mode ? ` · ${payment.late_fee_mode}` : ''}
        </p>
      )}
      {payment.late_fee_status === 'waived' && (
        <p className="text-xs text-gray-500" data-late-fee>
          Late fee {money(fee)} waived{payment.late_fee_waived_by ? ` by ${payment.late_fee_waived_by}` : ''}
        </p>
      )}
      {link?.status === 'created' && (
        <p className="text-xs text-teal-700">
          Payment link {money(link.amount)} sent {formatDate(link.created_at)}
        </p>
      )}
      {link?.problem && (
        <p className="text-xs font-medium text-red-700" title={link.problem}>
          <AlertTriangle size={12} className="inline" /> Paid by link after it was already paid · refund or keep as
          advance
        </p>
      )}
    </>
  );
}

export default function CollectDialog({
  state,
  payment,
  plan,
  customer,
  onClose,
  onChanged,
}: {
  state: CollectState;
  /** The latest copy of the installment, so the dialog shows changes after each action. */
  payment?: Payment;
  plan?: EMI;
  customer?: Customer;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const current = payment || state.payment;
  return state.kind === 'late_fee' ? (
    <LateFeeDialog payment={current} plan={plan} onClose={onClose} onChanged={onChanged} />
  ) : (
    <PayLinkDialog payment={current} plan={plan} customer={customer} onClose={onClose} onChanged={onChanged} />
  );
}

function useRun(onChanged: () => Promise<void> | void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run<T>(work: () => Promise<T>) {
    setBusy(true);
    setError('');
    try {
      const result = await work();
      await onChanged();
      return result;
    } catch (e) {
      setError(errorText(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function LateFeeDialog({
  payment,
  plan,
  onClose,
  onChanged,
}: {
  payment: Payment;
  plan?: EMI;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const manager = useManager();
  const ready = useRazorpayReady();
  const { busy, error, run } = useRun(onChanged);
  const status = payment.late_fee_status || '';
  const fee = Number(payment.late_fee) || 0;
  const onAutopay = status === 'due' && !!payment.late_fee_autopay?.addon_id;
  const rzp = plan?.razorpay?.subscription_id ? plan.razorpay : null;
  const canAutopay = ready && manager && !!rzp && ['active', 'authenticated', 'pending'].includes(rzp.status || '');
  const [amount, setAmount] = useState(fee ? String(fee) : '');
  const [note, setNote] = useState(payment.late_fee_note || '');
  const [toAutopay, setToAutopay] = useState(false);
  const [mode, setMode] = useState('Cash');
  const [date, setDate] = useState(today());
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const ids = { emi_id: payment.emi_id, payment_id: payment.id };
  const fee$ = (body: Record<string, any>) => paymentAPI.lateFee(payment.id, body);

  return (
    <Modal title={`Late fee · EMI ${payment.payment_number}`} onClose={onClose}>
      <p className="mb-3 text-sm text-gray-600">
        EMI {payment.payment_number} of {money(payment.amount)} was due {formatDate(payment.payment_date)}
        {payment.status === 'Done' && payment.received_at ? ` and paid ${formatDate(payment.received_at)}` : ''}. The
        late fee is kept separate from the installment{plan?.invoice_id ? ' and the invoice' : ''}.
      </p>
      {error && (
        <p role="alert" className="mb-3 text-red-700">
          {error}
        </p>
      )}

      {status === 'paid' && (
        <div className="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm">
          <p>
            <strong>{money(fee)}</strong> received {formatDate(payment.late_fee_paid_at)}
            {payment.late_fee_mode ? ` · ${payment.late_fee_mode}` : ''}
            {payment.late_fee_reference ? ` · Ref ${payment.late_fee_reference}` : ''}
            {payment.late_fee_received_by ? ` · by ${payment.late_fee_received_by}` : ''}
          </p>
          {manager && !/^pay_/.test(payment.late_fee_reference || '') && (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <input
                className="flex-1"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for undoing"
              />
              <button
                className="shop-secondary"
                disabled={busy}
                onClick={() => run(() => fee$({ action: 'unpaid', reason }))}
              >
                Undo receipt
              </button>
            </div>
          )}
        </div>
      )}

      {onAutopay && (
        <div className="mb-4 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm">
          <p>
            <strong>{money(fee)}</strong> will be added to the next AutoPay charge (added by{' '}
            {payment.late_fee_autopay?.by || 'staff'} on {formatDate(payment.late_fee_autopay?.added_at)}). It is marked
            received when Razorpay charges it.
          </p>
          {manager && (
            <button
              className="shop-secondary mt-2"
              disabled={busy}
              onClick={() => run(() => razorpay('latefee_autopay_remove', ids))}
            >
              Take off AutoPay
            </button>
          )}
        </div>
      )}

      {status !== 'paid' && !onAutopay && (
        <section className="mb-4">
          {status === 'waived' && (
            <p className="mb-2 text-sm text-gray-600">
              {money(fee)} was waived{payment.late_fee_waived_by ? ` by ${payment.late_fee_waived_by}` : ''}. Enter an
              amount to charge it again.
            </p>
          )}
          <div className="shop-form-grid">
            <Field label="Late fee (₹)">
              <input type="number" min={1} step="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Reason (optional)">
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. 12 days late" />
            </Field>
          </div>
          {canAutopay && (
            <label className="mt-2 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={toAutopay} onChange={(e) => setToAutopay(e.target.checked)} />
              Add it to the next Razorpay AutoPay charge
            </label>
          )}
          <button
            className="shop-primary mt-3"
            disabled={
              busy ||
              !(Number(amount) >= 1) ||
              (status === 'due' && Number(amount) === fee && note === (payment.late_fee_note || '') && !toAutopay)
            }
            onClick={async () => {
              const done = await run(async () => {
                if (status !== 'due' || Number(amount) !== fee || note !== (payment.late_fee_note || ''))
                  await fee$({ action: 'set', amount: Number(amount), note });
                if (toAutopay) await razorpay('latefee_autopay', ids);
                return true;
              });
              if (done && status !== 'due') onClose();
            }}
          >
            {status === 'due' ? 'Save' : status === 'waived' ? 'Charge again' : 'Add late fee'}
          </button>
        </section>
      )}

      {status === 'due' && !onAutopay && (
        <section className="border-t pt-4">
          <h3 className="mb-2 font-semibold">Customer paid the late fee</h3>
          <div className="shop-form-grid">
            <Field label="Mode">
              <select value={mode} onChange={(e) => setMode(e.target.value)}>
                {FEE_MODES.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </Field>
            <Field label="Received on">
              <input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Reference (optional)">
              <input value={reference} onChange={(e) => setReference(e.target.value)} />
            </Field>
          </div>
          <button
            className="shop-primary mt-3"
            disabled={busy || !date || date > today()}
            onClick={async () => {
              if (await run(() => fee$({ action: 'paid', mode, received_at: date, reference_id: reference })))
                onClose();
            }}
          >
            Mark {money(fee)} received
          </button>
          {manager && (
            <div className="mt-4 flex flex-wrap items-end gap-2 border-t pt-4">
              <input
                className="flex-1"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason (optional)"
              />
              <button
                className="shop-secondary"
                disabled={busy}
                onClick={async () => {
                  if (await run(() => fee$({ action: 'waive', reason }))) onClose();
                }}
              >
                Waive
              </button>
              <button
                className="shop-secondary"
                disabled={busy}
                onClick={async () => {
                  if (await run(() => fee$({ action: 'remove', reason }))) onClose();
                }}
              >
                Remove (added by mistake)
              </button>
            </div>
          )}
        </section>
      )}

      {status === 'waived' && manager && (
        <button
          className="shop-secondary"
          disabled={busy}
          onClick={async () => {
            if (await run(() => fee$({ action: 'remove' }))) onClose();
          }}
        >
          Remove late fee
        </button>
      )}
      <footer className="shop-modal-footer">
        <button className="shop-secondary" onClick={onClose}>
          Close
        </button>
      </footer>
    </Modal>
  );
}

function PayLinkDialog({
  payment,
  plan,
  customer,
  onClose,
  onChanged,
}: {
  payment: Payment;
  plan?: EMI;
  customer?: Customer;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const { busy, error, run } = useRun(onChanged);
  const [notice, setNotice] = useState('');
  const link = payment.pay_link;
  const open = link?.status === 'created' ? link : null;
  const installment = payment.status === 'Remaining';
  const feeDue =
    payment.late_fee_status === 'due' && !payment.late_fee_autopay?.addon_id ? Number(payment.late_fee) || 0 : 0;
  const [includeFee, setIncludeFee] = useState(feeDue > 0);
  const mobile = String(customer?.mobile || '')
    .replace(/\D/g, '')
    .slice(-10);
  const [notify, setNotify] = useState(mobile.length === 10);
  const rzp = plan?.razorpay?.subscription_id ? plan.razorpay : null;
  const covered = !!rzp && installment && payment.payment_number >= (Number(rzp.first_installment) || 1);
  const failed = covered && ['pending', 'halted'].includes(rzp?.status || '');
  const autopayWillCharge = covered && AUTOPAY_CHARGES.includes(rzp?.status || '');
  const withFee = installment ? includeFee : true;
  const amount = (installment ? Number(payment.amount) : 0) + (withFee ? feeDue : 0);
  const ids = { emi_id: payment.emi_id, payment_id: payment.id };
  const name = customer?.name || plan?.customer_name || 'Customer';

  async function create(fresh = false) {
    const result: any = await run(() =>
      razorpay('paylink', { ...ids, include_late_fee: withFee, notify: notify && mobile.length === 10, fresh }),
    );
    if (!result) return;
    setNotice(
      result.contact_rejected
        ? `Razorpay did not accept the mobile number ${mobile}, so it could not send the SMS. Share the link yourself.`
        : result.late_fee_separate
          ? "This is Razorpay's own link for the failed AutoPay charge, so the late fee is not in it. Collect the late fee separately."
          : result.reused
            ? 'The open link for this amount is shown again.'
            : notify && mobile.length === 10 && result.pay_link?.kind === 'link'
              ? `Link created. Razorpay is sending it by SMS to ${mobile}.`
              : 'Link created. Share it with the customer.',
    );
  }

  return (
    <Modal title={`Payment link · EMI ${payment.payment_number}`} onClose={onClose}>
      {error && (
        <p role="alert" className="mb-3 text-red-700">
          {error}
        </p>
      )}
      {notice && <p className="mb-3 rounded border border-teal-200 bg-teal-50 px-2 py-1 text-sm">{notice}</p>}
      {link?.problem && (
        <p role="alert" className="mb-3 rounded border border-red-200 bg-red-50 px-2 py-1 text-sm text-red-800">
          <AlertTriangle size={14} className="inline" /> {link.problem}
        </p>
      )}
      {link?.status === 'paid' && !open && (
        <p className="mb-3 rounded border border-green-200 bg-green-50 px-2 py-1 text-sm">
          The last link was paid{link.paid_at ? ` on ${formatDate(link.paid_at)}` : ''}
          {link.payment_id ? ` (${link.payment_id})` : ''}.
        </p>
      )}

      {open ? (
        <>
          <p className="mb-2 text-sm">
            {open.kind === 'invoice'
              ? "Razorpay's own link for the failed AutoPay charge. Paying it settles that charge, so Razorpay stops retrying."
              : `Razorpay payment link for ${money(open.amount)}${open.late_fee ? ` (includes late fee ${money(open.late_fee)})` : ''}.`}{' '}
            Made by {open.by || 'staff'} on {formatDate(open.created_at)}. The installment is marked paid by itself when
            the customer pays.
          </p>
          <p className="mb-3 break-all rounded bg-gray-50 p-2 font-mono text-sm">{open.url}</p>
          <div className="flex flex-wrap gap-2">
            <button className="shop-secondary" onClick={() => void navigator.clipboard?.writeText(open.url)}>
              <Copy size={15} /> Copy link
            </button>
            <CustomerMessageActions
              label="SMS link"
              message={{
                phone: customer?.mobile,
                customer_id: customer?.id || plan?.customer_id,
                customer_name: name,
                source: 'payment-link',
                text: `Dear ${name}, please pay ${money(open.amount)} for your ${plan?.product_name || ''} EMI ${payment.payment_number}: ${open.url}`,
              }}
            />
            <button
              className="shop-secondary"
              disabled={busy}
              onClick={async () => {
                const r: any = await run(() => razorpay('paylink_check', ids));
                if (r)
                  setNotice(
                    r.pay_link?.status === 'paid'
                      ? 'Paid. The installment has been recorded.'
                      : `Not paid yet${r.status && r.status !== 'created' ? ` (link ${r.status})` : ''}.`,
                  );
              }}
            >
              <RefreshCw size={15} /> Check payment
            </button>
            <button
              className="shop-secondary"
              disabled={busy}
              onClick={async () => {
                if (await run(() => razorpay('paylink_cancel', ids))) setNotice('Link cancelled.');
              }}
            >
              <XCircle size={15} /> Cancel link
            </button>
          </div>
          {open.kind === 'link' && (installment || feeDue > 0) && Math.abs(open.amount - amount) > 0.005 && (
            <button className="shop-secondary mt-3" disabled={busy} onClick={() => void create(true)}>
              Replace with a new link for {money(amount)}
            </button>
          )}
        </>
      ) : installment || feeDue > 0 ? (
        <>
          {failed && (
            <p className="mb-3 rounded border border-orange-200 bg-orange-50 px-2 py-1 text-sm">
              The AutoPay charge failed. The app shares Razorpay&apos;s own link for that charge, so paying it stops the
              retries.
            </p>
          )}
          {autopayWillCharge && (
            <p className="mb-3 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-sm">
              AutoPay will also charge this EMI on its date. If the customer pays this link first, that AutoPay charge
              counts as an advance on the next EMI.
            </p>
          )}
          {installment && feeDue > 0 && !failed && (
            <label className="mb-2 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={includeFee} onChange={(e) => setIncludeFee(e.target.checked)} />
              Include the late fee of {money(feeDue)}
            </label>
          )}
          <label className="mb-3 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={mobile.length !== 10}
              checked={notify && mobile.length === 10}
              onChange={(e) => setNotify(e.target.checked)}
            />
            {mobile.length === 10
              ? `Razorpay sends the link by SMS to ${mobile}`
              : 'No 10-digit mobile number on the customer; share the link yourself'}
          </label>
          {!failed && (
            <p className="mb-3 text-sm">
              Amount: <strong>{money(amount)}</strong>
              {!installment ? ' (late fee only)' : ''}
            </p>
          )}
          <button className="shop-primary" disabled={busy || (!failed && amount < 1)} onClick={() => void create()}>
            Create link
          </button>
        </>
      ) : (
        <p className="text-sm text-gray-600">Nothing is due on this installment.</p>
      )}
      <footer className="shop-modal-footer">
        <button className="shop-secondary" onClick={onClose}>
          Close
        </button>
      </footer>
    </Modal>
  );
}
