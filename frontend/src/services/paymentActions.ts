import { paymentAPI, emiAPI } from './api';
import type { EMI, Payment, SubscriptionStatus } from '../types/index';

// Marks a payment Done/Remaining (recording how it was paid) and keeps the
// parent EMI's status in sync. Returns the EMI's new status if it changed.
export async function setPaymentStatus(
  payment: Payment,
  status: 'Done' | 'Remaining',
  mode: string,
  allPayments: Payment[],
  emis: EMI[],
): Promise<SubscriptionStatus | null> {
  await paymentAPI.update(payment.id, { status, payment_date: payment.payment_date, mode });

  const emi = emis.find((e) => e.id === payment.emi_id);
  if (!emi || emi.subscription_status === 'Defaulted') return null;

  const siblings = allPayments
    .filter((p) => p.emi_id === payment.emi_id)
    .map((p) => (p.id === payment.id ? { ...p, status } : p));
  const allDone = siblings.length > 0 && siblings.every((p) => p.status === 'Done');
  const desired: SubscriptionStatus = allDone ? 'Completed' : 'Ongoing';

  if (emi.subscription_status !== desired) {
    if (!emi.invoice_id) await emiAPI.update(emi.id, { subscription_status: desired });
    return desired;
  }
  return null;
}
