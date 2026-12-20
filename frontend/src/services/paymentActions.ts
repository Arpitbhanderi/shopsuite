import { paymentAPI, emiAPI } from './api';
import type { EMI, Payment, SubscriptionStatus } from '../types/index';

/** Optional details recorded with a payment, or a reason when one is undone. */
export interface PaymentDetails {
  received_at?: string;
  reference_id?: string;
  notes?: string;
  reason?: string;
}

// Marks a payment Done/Remaining (recording how it was paid) and keeps the
// parent EMI's status in sync. Returns the EMI's new status if it changed.
export async function setPaymentStatus(
  payment: Payment,
  status: 'Done' | 'Remaining',
  mode: string,
  allPayments: Payment[],
  emis: EMI[],
  details: PaymentDetails = {},
): Promise<SubscriptionStatus | null> {
  await paymentAPI.update(payment.id, { status, payment_date: payment.payment_date, mode, ...details });

  const emi = emis.find((e) => e.id === payment.emi_id);
  if (!emi || emi.subscription_status === 'Defaulted') return null;

  const siblings = allPayments
    .filter((p) => p.emi_id === payment.emi_id)
    .map((p) => (p.id === payment.id ? { ...p, status } : p));
  const allDone = siblings.length > 0 && siblings.every((p) => p.status === 'Done');
  const desired: SubscriptionStatus = allDone ? 'Completed' : 'Ongoing';

  if (emi.subscription_status !== desired) {
    if (!emi.invoice_id)
      await emiAPI.update(emi.id, {
        subscription_status: desired,
        change_reason: allDone ? 'All installments paid' : 'An installment was undone',
      } as Partial<EMI>);
    return desired;
  }
  return null;
}

/** Saves corrected details (date, mode, reference, note) for an already paid installment. */
export async function correctPayment(payment: Payment, mode: string, details: PaymentDetails) {
  const saved = await paymentAPI.update(payment.id, {
    status: 'Done',
    payment_date: payment.payment_date,
    mode,
    ...details,
  });
  return saved.data;
}
