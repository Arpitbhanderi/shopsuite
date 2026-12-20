// Razorpay AutoPay runs through the shop's Cloud Function, so it is available
// only in the online (Firebase) app. The Razorpay secret never reaches the browser.
export const razorpayAvailable = import.meta.env.VITE_FIREBASE_ONLY === '1';

export type RazorpayAction =
  | 'status'
  | 'preview'
  | 'create'
  | 'prepare'
  | 'attach'
  | 'discard'
  | 'link'
  | 'sync'
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'unlink'
  | 'list'
  | 'paylink'
  | 'paylink_check'
  | 'paylink_cancel'
  | 'latefee_autopay'
  | 'latefee_autopay_remove';

export async function razorpay(action: RazorpayAction, data: Record<string, any> = {}) {
  if (!razorpayAvailable) throw new Error('Razorpay AutoPay works in the online app.');
  const { callFunction } = await import('../firebase/client');
  return callFunction('razorpay', { action, ...data });
}

let status: Promise<{ configured: boolean; mode: string | null }> | null = null;
/** Whether the AutoPay server is deployed and has Razorpay keys. Asked once per session. */
export function razorpayStatus() {
  if (!razorpayAvailable) return Promise.resolve({ configured: false, mode: null });
  status ||= razorpay('status').catch(() => {
    status = null; // not deployed yet or offline: ask again next time
    return { configured: false, mode: null };
  });
  return status;
}

export const AUTOPAY_STATUS: Record<string, { label: string; tone: string }> = {
  created: { label: 'Waiting for customer approval', tone: 'bg-amber-100 text-amber-800' },
  authenticated: { label: 'Mandate approved', tone: 'bg-sky-100 text-sky-800' },
  active: { label: 'Active', tone: 'bg-green-100 text-green-800' },
  pending: { label: 'Charge failed · retrying', tone: 'bg-orange-100 text-orange-800' },
  halted: { label: 'Stopped after failures', tone: 'bg-red-100 text-red-800' },
  paused: { label: 'Paused', tone: 'bg-gray-200 text-gray-800' },
  cancelled: { label: 'Cancelled', tone: 'bg-gray-200 text-gray-800' },
  completed: { label: 'Completed', tone: 'bg-green-100 text-green-800' },
  expired: { label: 'Link expired', tone: 'bg-gray-200 text-gray-800' },
};
export const LIVE_AUTOPAY = ['created', 'authenticated', 'active', 'pending', 'paused'];
export const unixDate = (value?: number | null) =>
  value ? new Date(value * 1000).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
