import { formatDate } from '../utils';
// Dialogs used by the sales, estimates, stock and khata workbench. Each takes its
// state and actions from ShopWorkbench, which owns loading and saving.
import NumberInput from './NumberInput';
import SendSmsOption from './SendSmsOption';
import { CustomerMessageActions } from './CustomerMessageActions';
import { paymentMessage } from '../services/customerMessages';
import { Empty, Field, Modal, Stat, money } from './ShopUI';

const customerFields = [
  ['name', 'Customer name *'],
  ['mobile', 'Mobile number (optional)'],
  ['address', 'Address'],
  ['city', 'City / village'],
  ['pin_code', 'Pin code'],
  ['gstin', 'GSTIN (optional)'],
];
export const emptyCustomer = () => ({ name: '', mobile: '', address: '', city: '', pin_code: '', gstin: '' });

export function AddCustomerDialog({
  customer,
  onChange,
  onClose,
  onSave,
  busy,
}: {
  customer: any;
  onChange: (customer: any) => void;
  onClose: () => void;
  onSave: () => void;
  busy: boolean;
}) {
  return (
    <Modal title="Add customer" onClose={onClose}>
      <p className="mb-4 text-sm text-slate-500">Use a named customer for credit sales to track their balance.</p>
      <div className="space-y-4">
        {customerFields.map(([k, l]) => (
          <Field key={k} label={l}>
            <input value={customer[k] || ''} onChange={(e) => onChange({ ...customer, [k]: e.target.value })} />
          </Field>
        ))}
      </div>
      <footer className="shop-modal-footer">
        <button className="shop-primary" disabled={busy} onClick={onSave}>
          Save customer
        </button>
      </footer>
    </Modal>
  );
}

export function DeleteRecordDialog({
  confirm,
  onClose,
  onDelete,
  busy,
}: {
  confirm: { kind: string; doc: any };
  onClose: () => void;
  onDelete: () => void;
  busy: boolean;
}) {
  return (
    <Modal title="Delete record?" onClose={onClose}>
      <p className="font-semibold mb-3">{confirm.doc.number || confirm.doc.name}</p>
      <p className="text-sm text-slate-600">
        {confirm.kind === 'invoices'
          ? (confirm.doc.installment_plan_id
              ? 'This also deletes its installment plan and schedule. Received payment receipts are retained. '
              : '') +
            'This removes the invoice from active sales and restores stock. Payment history is retained for reference. This does not refund money to the customer.'
          : confirm.kind === 'products'
            ? 'This removes the product from your catalogue. Existing bills retain their item details. CSV import will not recreate it.'
            : 'This removes the quotation. Any invoice created from it is retained.'}
      </p>
      <footer className="shop-modal-footer">
        <button className="shop-secondary" onClick={onClose}>
          Keep record
        </button>
        <button className="shop-danger" disabled={busy} onClick={onDelete}>
          Delete record
        </button>
      </footer>
    </Modal>
  );
}

export interface Receipt {
  amount: string;
  mode: string;
  payment_date: string;
  notes: string;
}

export function ReceivePaymentDialog({
  invoice,
  receipt,
  onReceiptChange,
  history,
  customers,
  sendSms,
  onSendSmsChange,
  onClose,
  onSave,
  busy,
}: {
  invoice: any;
  receipt: Receipt;
  onReceiptChange: (receipt: Receipt) => void;
  history: any[];
  customers: any[];
  sendSms: boolean;
  onSendSmsChange: (value: boolean) => void;
  onClose: () => void;
  onSave: () => void;
  busy: boolean;
}) {
  return (
    <Modal title={`Receive payment · ${invoice.number}`} onClose={onClose}>
      <div className="shop-stats">
        <Stat label="Bill total" value={money(invoice.total)} />
        <Stat label="Balance due" value={money(invoice.remaining_amount ?? invoice.total)} />
      </div>
      <div className="shop-form-grid">
        <Field label="Amount received (₹)">
          <NumberInput
            type="number"
            min="0.01"
            step="0.01"
            max={invoice.remaining_amount}
            value={receipt.amount}
            onChange={(e) => onReceiptChange({ ...receipt, amount: e.target.value })}
          />
        </Field>
        <Field label="Payment date">
          <input
            type="date"
            value={receipt.payment_date}
            onChange={(e) => onReceiptChange({ ...receipt, payment_date: e.target.value })}
          />
        </Field>
        <Field label="Payment mode">
          <select value={receipt.mode} onChange={(e) => onReceiptChange({ ...receipt, mode: e.target.value })}>
            {['Cash', 'UPI', 'Card', 'Bank transfer'].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </Field>
        <Field label="Reference / notes">
          <input value={receipt.notes} onChange={(e) => onReceiptChange({ ...receipt, notes: e.target.value })} />
        </Field>
      </div>
      <h3 className="mt-6 mb-3 font-semibold">Payment history</h3>
      {history.length ? (
        history.map((p) => (
          <div className="shop-history" key={p.id}>
            <span>
              {formatDate(p.payment_date)} · {p.mode}
              <small>{p.notes}</small>
            </span>
            <strong>{money(p.amount)}</strong>
            <CustomerMessageActions message={paymentMessage(invoice, p, customers)} label="SMS acknowledgement" />
          </div>
        ))
      ) : (
        <Empty>No payments received yet.</Empty>
      )}
      <SendSmsOption
        includePdf
        checked={sendSms}
        onChange={onSendSmsChange}
        phone={invoice.customer_mobile || customers.find((c) => c.id === invoice.customer_id)?.mobile}
        busy={busy}
      />
      <footer className="shop-modal-footer">
        <button className="shop-primary" disabled={busy || Number(invoice.remaining_amount) === 0} onClick={onSave}>
          Record payment
        </button>
      </footer>
    </Modal>
  );
}
