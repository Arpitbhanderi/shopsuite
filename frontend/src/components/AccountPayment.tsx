import { formatDate } from '../utils';
import { useRef, useState } from 'react';
import { allocateCreditPayment, paise } from '../../../backend/src/creditPayments';
import api from '../services/api';
import { Field, Modal, money, today, errorText } from './ShopUI';

export default function AccountPayment({
  account,
  onClose,
  onSaved,
}: {
  account: any;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [amount, setAmount] = useState(''),
    [mode, setMode] = useState('Cash'),
    [date, setDate] = useState(today()),
    [notes, setNotes] = useState(''),
    [order, setOrder] = useState('oldest');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [result, setResult] = useState<any>(null),
    [attempted, setAttempted] = useState(false);
  const requestId = useRef(crypto.randomUUID()),
    inFlight = useRef(false);
  const allocations = allocateCreditPayment(account.invoices, Number(amount), order);
  const balance = Number(account.balance);
  const invalid =
    !Number.isFinite(Number(amount)) ||
    Number(amount) <= 0 ||
    Number(amount) > balance ||
    Math.abs(Number(amount) * 100 - paise(amount)) > 0.00001 ||
    allocations.length > 150 ||
    !date;
  async function save() {
    if (inFlight.current || invalid || result) return;
    inFlight.current = true;
    setBusy(true);
    setAttempted(true);
    setError('');
    try {
      const r = await api.post(`/invoices/customer/${account.id}/payment`, {
        amount: Number(amount),
        mode,
        payment_date: date,
        notes,
        order,
        request_id: requestId.current,
        allocations,
      });
      setResult(r.data);
      await onSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <Modal
      title={`Receive account payment · ${account.name}`}
      wide
      onClose={() => {
        if (!inFlight.current) onClose();
      }}
    >
      {result ? (
        <>
          <div className="campaign-notice" role="status">
            Payment received: <strong>{money(result.amount)}</strong> across {result.allocations.length} bills. Account
            balance: <strong>{money(result.balance_after)}</strong>.
          </div>
          <p>
            {formatDate(result.payment_date)} · {result.mode}
          </p>
          <small>Receipt reference: {result.id}</small>
        </>
      ) : (
        <>
          <p className="mb-4">
            Enter the amount once. It will automatically pay outstanding khata bills in the order below. Current
            balance: <strong>{money(balance)}</strong>.
          </p>
          <fieldset disabled={busy || attempted}>
            <div className="shop-form-grid">
              <Field label="Amount received ₹">
                <input
                  autoFocus
                  type="number"
                  min="0.01"
                  max={balance}
                  step="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </Field>
              <Field label="Apply payment to">
                <select value={order} onChange={(e) => setOrder(e.target.value)}>
                  <option value="oldest">Oldest bills first</option>
                  <option value="due">Earliest due date first</option>
                </select>
              </Field>
              <Field label="Payment date">
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label="Payment mode">
                <select value={mode} onChange={(e) => setMode(e.target.value)}>
                  {['Cash', 'UPI', 'Card', 'Bank transfer', 'Mandate'].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </Field>
              <Field label="Notes / reference">
                <input maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
            </div>
            <button className="shop-secondary" onClick={() => setAmount(String(balance))}>
              Pay full balance
            </button>
          </fieldset>
          {amount && invalid && (
            <p className="text-red-700 mt-3" role="alert">
              Enter up to {money(balance)} with at most two decimal places. A payment can cover up to 150 bills.
            </p>
          )}
        </>
      )}
      <h3 className="mt-6 mb-3 font-semibold">{result ? 'Saved allocation' : 'Payment allocation preview'}</h3>
      <div className="shop-table-wrap">
        <table className="shop-table">
          <thead>
            <tr>
              <th>Bill</th>
              <th>Balance before</th>
              <th>Applied payment</th>
              <th>Balance after</th>
            </tr>
          </thead>
          <tbody>
            {(result?.allocations || allocations).map((a: any) => (
              <tr key={a.invoice_id}>
                <td>
                  <strong>{a.number}</strong>
                </td>
                <td>{money(a.remaining_before)}</td>
                <td>{money(a.amount)}</td>
                <td>{money(a.remaining_after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!result && allocations.length > 0 && !invalid && (
        <p className="mt-3">
          {allocations.filter((a) => a.remaining_after === 0).length} bills settled · Account balance after payment{' '}
          {money(balance - Number(amount))}
        </p>
      )}
      {error && (
        <p className="campaign-notice" role="alert">
          {error}
          {!result &&
            ' If the connection failed, retry with the same details to check or finish this payment without recording it twice. If balances changed, close and reopen to refresh.'}
        </p>
      )}
      <footer className="shop-modal-footer">
        <button className="shop-secondary" disabled={busy} onClick={onClose}>
          {result ? 'Done' : 'Close'}
        </button>
        {!result && (
          <button className="shop-primary" disabled={busy || invalid} onClick={() => void save()}>
            {busy ? 'Saving payment…' : attempted ? 'Retry same payment' : 'Receive & distribute payment'}
          </button>
        )}
      </footer>
    </Modal>
  );
}
