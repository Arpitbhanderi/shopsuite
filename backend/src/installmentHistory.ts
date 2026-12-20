import { v4 as uuidv4 } from 'uuid';

// Append-only history kept on each installment payment and plan, so the shop can
// see who received or reversed a payment and who changed a plan, and when.
export type InstallmentAction = 'created' | 'paid' | 'undone' | 'edited' | 'status' | 'late_fee' | 'link';

export function actor(req: any) {
  const staff = req?.staff;
  return { by: String(staff?.name || 'Shop user'), by_id: String(staff?.id || ''), role: String(staff?.role || '') };
}

export const todayIST = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export function historyEntry(req: any, action: InstallmentAction, extra: Record<string, any> = {}) {
  return { id: uuidv4(), at: new Date().toISOString(), action, ...actor(req), ...extra };
}

/** A received date chosen by the user: YYYY-MM-DD, real, and not in the future. */
export function receivedDate(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const text = String(value);
  const date = new Date(text + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) return null;
  if (text > todayIST()) return null;
  return text;
}

export const shortText = (value: unknown, max = 200) => String(value ?? '').trim().slice(0, max);

/** How a customer pays a plan's installments. Razorpay plans are detected from their subscription. */
export const COLLECTION_METHODS = ['Cash', 'UPI', 'UPI mandate', 'Bank mandate', 'Cheque', 'Razorpay AutoPay', 'Mixed'];
export const collectionMethod = (value: unknown) => (COLLECTION_METHODS.includes(String(value)) ? String(value) : '');

/** A plan whose Razorpay subscription may still charge the customer. */
export const AUTOPAY_LIVE = ['created', 'authenticated', 'active', 'pending', 'halted', 'paused'];
export const autopayLive = (plan: any) => !!plan?.razorpay?.subscription_id && AUTOPAY_LIVE.includes(String(plan.razorpay.status || ''));
