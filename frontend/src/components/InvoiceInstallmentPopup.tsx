import NumberInput from './NumberInput';
import CustomerSelector from './CustomerSelector';
import { Field, Modal, money } from './ShopUI';
import { useEffect, useState } from 'react';
import { installmentEndDate, newInstallmentDefaults } from '../services/installments';
import { methodChoices } from '../services/collection';
import { razorpayStatus } from '../services/razorpay';

export default function InvoiceInstallmentPopup({
  draft,
  error,
  customers,
  productPrice,
  onChange,
  onClose,
  onSave,
}: {
  draft: any;
  error: string;
  customers: any[];
  productPrice: number;
  onChange: (patch: any) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const customer = customers.find((c) => c.id === draft.customer_id);
  const [autopayReady, setAutopayReady] = useState(false);
  useEffect(() => {
    void razorpayStatus().then((s) => setAutopayReady(s.configured));
  }, []);
  const autopay = draft.installment_collection_method === 'Razorpay AutoPay';
  const total = Math.round((productPrice + Number(draft.installment_file_charge || 0)) * 100) / 100;
  const balance = total - Number(draft.initial_payment || 0);
  const count = Number(draft.installment_count || 0);
  const exact = count > 0 && balance > 0 ? Math.floor((balance * 100 + 0.000001) / count) / 100 : 0;
  // Must match the server: AutoPay uses whole rupees and puts the remainder (≥ ₹1) on the first installment.
  const autopayMonthly = (() => {
    if (count <= 1 || balance <= 0) return exact;
    const whole = Math.floor(balance / count + 0.000001),
      rest = balance - whole * count;
    return rest > 0.000001 && rest < 1 ? whole - 1 : whole;
  })();
  const monthly = autopay ? autopayMonthly : exact;
  const firstAmount = autopay && count > 1 ? Math.round((balance - monthly * (count - 1)) * 100) / 100 : monthly;
  const defaults = newInstallmentDefaults();
  const end = installmentEndDate(
    draft.installment_start_date || defaults.start,
    count,
    Number(draft.installment_day ?? defaults.day),
  );
  return (
    <Modal title="Invoice installment plan" wide onClose={onClose}>
      <p className="text-sm mb-4">
        The plan is created with this invoice when you save the document. Product price follows the invoice items and
        discount.
      </p>
      {error && (
        <p role="alert" className="text-red-700 mb-4">
          {error}
        </p>
      )}
      <div className="shop-form-grid">
        <CustomerSelector
          customers={customers}
          value={draft.customer_id || ''}
          onChange={(customer_id) => onChange({ customer_id })}
        />
        <Field label="City / village">
          <input readOnly value={customer?.city || customer?.address || ''} placeholder="From customer details" />
        </Field>
        <Field label="Product Name *">
          <input
            value={draft.installment_product_name || ''}
            onChange={(e) => onChange({ installment_product_name: e.target.value })}
          />
        </Field>
        <Field label="Product Price (from invoice)">
          <input readOnly value={money(productPrice)} />
        </Field>
        <Field label="File Charge">
          <NumberInput
            type="number"
            min="0"
            step="0.01"
            value={draft.installment_file_charge || 0}
            onChange={(e) => onChange({ installment_file_charge: Number(e.target.value) })}
          />
        </Field>
        <Field label="Total (auto)">
          <input readOnly value={money(total)} />
        </Field>
        <Field label="Down Payment">
          <NumberInput
            type="number"
            min="0"
            step="0.01"
            value={draft.initial_payment || 0}
            onChange={(e) => onChange({ initial_payment: Number(e.target.value) })}
          />
        </Field>
        <Field label="Financed Amount (auto)">
          <input readOnly value={money(balance)} />
        </Field>
        <Field
          label="EMI Amount (auto)"
          hint={
            autopay
              ? `Whole rupees for Razorpay. First installment ${money(firstAmount)} includes the remainder; the rest are equal.`
              : 'The last installment includes any rounding difference.'
          }
        >
          <input readOnly value={money(monthly)} />
        </Field>
        <Field label="Total EMIs *">
          <NumberInput
            type="number"
            min="1"
            max="120"
            value={draft.installment_count ?? defaults.count}
            onChange={(e) => onChange({ installment_count: Number(e.target.value) })}
          />
        </Field>
        <Field label="EMI Day of Month (1-31)">
          <NumberInput
            type="number"
            min="1"
            max="31"
            value={draft.installment_day ?? defaults.day}
            onChange={(e) => onChange({ installment_day: Number(e.target.value) })}
          />
        </Field>
        <Field
          label="EMI Start Date"
          hint="The first payment falls on the selected day on or after this date; shorter months use their last day."
        >
          <input
            type="date"
            value={draft.installment_start_date || defaults.start}
            onChange={(e) => onChange({ installment_start_date: e.target.value })}
          />
        </Field>
        <Field label="EMI End Date (auto)">
          <input type="date" readOnly value={end} />
        </Field>
        <Field label="How the customer pays installments">
          <select
            aria-label="How the customer pays installments"
            value={draft.installment_collection_method || ''}
            onChange={(e) => onChange({ installment_collection_method: e.target.value })}
          >
            <option value="">Not set</option>
            {methodChoices(draft.installment_collection_method)
              .filter((m) => m !== 'Razorpay AutoPay' || autopayReady)
              .map((m) => (
                <option key={m}>{m}</option>
              ))}
          </select>
        </Field>
        <Field label="Plan notes (guarantor, cheque details, anything to remember)">
          <textarea
            aria-label="Plan notes"
            maxLength={500}
            rows={2}
            value={draft.installment_notes || ''}
            onChange={(e) => onChange({ installment_notes: e.target.value })}
          />
        </Field>
        <Field label="Down payment mode">
          <select value={draft.payment_mode || 'Cash'} onChange={(e) => onChange({ payment_mode: e.target.value })}>
            {['Cash', 'UPI', 'Card', 'Bank transfer'].map((mode) => (
              <option key={mode}>{mode}</option>
            ))}
          </select>
        </Field>
      </div>
      {autopay && (
        <div className="mt-4 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm">
          <p>
            When you save the invoice, a Razorpay AutoPay subscription is created for these installments and you get the
            approval link to send to the customer. Each charge is recorded on the plan automatically.
          </p>
          <label className="mt-2 flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.installment_autopay_notify !== false}
              onChange={(e) => onChange({ installment_autopay_notify: e.target.checked })}
            />
            Razorpay also sends the link by SMS to {customer?.mobile || 'the customer (no mobile saved)'}
          </label>
        </div>
      )}
      <footer className="shop-modal-footer">
        <button className="shop-secondary" onClick={onClose}>
          Cancel
        </button>
        <button className="shop-primary" onClick={onSave}>
          Use installment details
        </button>
      </footer>
    </Modal>
  );
}
