import { useState } from 'react';
import type { EMI, Payment } from '../types/index';
import type { PaymentDetails } from '../services/paymentActions';
import { formatDate } from '../utils/index';
import { Field, Modal, errorText, money, today } from './ShopUI';
import { PAYMENT_MODES } from './MarkPaid';

export type PaymentDialogKind = 'pay' | 'edit' | 'undo';
export interface PaymentDialogState {
  kind: PaymentDialogKind;
  payment: Payment;
}

const MODES = [...PAYMENT_MODES, 'Card', 'Bank transfer', 'Cheque'];

// Records an installment with its received date, reference and note; corrects
// those details on a paid installment; or undoes a payment with a reason.
export default function PaymentDialog({
  state,
  plan,
  onClose,
  onSubmit,
}: {
  state: PaymentDialogState;
  plan?: EMI;
  onClose: () => void;
  onSubmit: (mode: string, details: PaymentDetails) => Promise<void>;
}) {
  const { kind, payment } = state;
  const [mode, setMode] = useState(payment.mode || 'Cash');
  const [date, setDate] = useState((kind === 'edit' && payment.received_at) || today());
  const [reference, setReference] = useState(kind === 'edit' ? payment.reference_id || '' : '');
  const [notes, setNotes] = useState(kind === 'edit' ? payment.notes || '' : '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const title =
    kind === 'pay'
      ? `Receive installment ${payment.payment_number}`
      : kind === 'edit'
        ? `Correct installment ${payment.payment_number}`
        : `Undo installment ${payment.payment_number}`;
  const invalidDate = kind !== 'undo' && (!date || date > today());

  async function save() {
    setBusy(true);
    setError('');
    try {
      await onSubmit(
        kind === 'undo' ? '' : mode,
        kind === 'undo'
          ? { reason: reason.trim() }
          : { received_at: date, reference_id: reference.trim(), notes: notes.trim() },
      );
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={title} onClose={() => !busy && onClose()}>
      <p className="mb-4 text-sm text-gray-600">
        {plan ? `${plan.customer_name} · ${plan.product_name} · ` : ''}
        {money(payment.amount)} due {formatDate(payment.payment_date)}
        {kind !== 'pay' && payment.received_at && (
          <>
            {' '}
            · received {formatDate(payment.received_at)}
            {payment.received_by ? ` by ${payment.received_by}` : ''}
          </>
        )}
      </p>
      {kind === 'undo' ? (
        <>
          <p className="mb-3">
            This marks the installment unpaid again and removes its receipt. The history keeps a record that it was paid
            and undone.
          </p>
          <Field label="Reason (shown in history)">
            <input
              maxLength={200}
              value={reason}
              placeholder="For example: marked by mistake, cheque bounced"
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Payment mode">
            <select value={mode} onChange={(e) => setMode(e.target.value)}>
              {[...new Set([...MODES, mode])].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </Field>
          <Field label="Received on" hint={invalidDate ? 'Choose today or an earlier date' : undefined}>
            <input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Reference (UPI / cheque no.)">
            <input maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
          <Field label="Note">
            <input
              maxLength={200}
              value={notes}
              placeholder="For example: paid by son"
              onChange={(e) => setNotes(e.target.value)}
            />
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
        <button
          className={kind === 'undo' ? 'shop-danger' : 'shop-primary'}
          disabled={busy || invalidDate}
          onClick={() => void save()}
        >
          {busy
            ? 'Saving…'
            : kind === 'pay'
              ? `Mark paid · ${money(payment.amount)}`
              : kind === 'edit'
                ? 'Save correction'
                : 'Undo payment'}
        </button>
      </footer>
    </Modal>
  );
}
