// Razorpay AutoPay rules for installment plans. No network or database access
// here: everything works on a Shop, so it is tested with in-memory records.
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Shop } from './shop.js';

/** One successful Razorpay subscription charge. */
export interface Charge { payment_id: string; amount: number; paid_at: number; method?: string }

export const ACTIVE = ['created', 'authenticated', 'active', 'pending', 'paused'];
const istDay = (unix: number) => new Date(unix * 1000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const rupees = (n: number) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const isRazorpayRef = (ref: unknown) => /^pay_/.test(String(ref || ''));
const round2 = (n: number) => Math.round(n * 100) / 100;
/** The app's payment mode for a Razorpay payment method. */
export const modeOfMethod = (method: unknown) =>
  ({ upi: 'UPI', card: 'Card', emi: 'Card', netbanking: 'Bank transfer', emandate: 'Mandate', nach: 'Mandate' } as Record<string, string>)[String(method || '')] || 'UPI';

/** Changes an installment record directly and adds a history entry to it. */
export function updatePayment(shop: Shop, paymentId: string, patch: Record<string, any>, entry?: { action: string; by: string; note: string; role?: string; amount?: number; reference?: string }) {
  const payment = shop.store.payments?.[paymentId];
  if (!payment) throw new Error('Installment not loaded');
  const next: any = { ...payment, ...patch, updated_at: new Date().toISOString() };
  if (entry) next.history = [...(payment.history || []), { id: randomUUID(), at: new Date().toISOString(), by_id: entry.by === 'Razorpay' ? 'razorpay' : '', role: '', ...entry }].slice(-100);
  shop.store.payments[paymentId] = next;
}

export function verifySignature(rawBody: Buffer | string, signature: string, secret: string) {
  if (!signature || !secret) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(String(signature));
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function loadPlan(shop: Shop, emiId: string) {
  const plan = await shop.loadDoc('emis', emiId);
  if (!plan) throw Object.assign(new Error('Installment plan not found'), { status: 404 });
  const payments = (await shop.query('payments', 'emi_id', emiId)).sort((a, b) => a.payment_number - b.payment_number);
  return { plan, payments };
}

/**
 * The installments a new subscription would collect: the unpaid ones from the
 * first unpaid installment while the amount stays the same. A larger first
 * installment (an invoice plan's rounding) is charged with a one-time add-on on
 * the first charge. A different last amount is left for the shop to collect.
 */
export function coverage(plan: any, payments: any[], now = Date.now()) {
  const unpaid = payments.filter((p) => p.status === 'Remaining');
  if (!unpaid.length) return { error: 'Every installment of this plan is already paid.' };
  const first = unpaid[0];
  const run = payments.filter((x) => x.payment_number >= first.payment_number);
  const firstAmount = Number(first.amount), second = run[1]?.status === 'Remaining' ? Number(run[1].amount) : NaN;
  let amount = second > 0 && firstAmount > second ? second : firstAmount;
  let addon = Math.round((firstAmount - amount) * 100) / 100;
  let start = 0;
  // Razorpay accepts an add-on only from ₹1: a smaller difference leaves the first installment for the shop.
  if (addon > 0 && addon < 1) { addon = 0; start = 1; amount = second; }
  const covered: any[] = [run[start]];
  for (const p of run.slice(start + 1)) {
    if (p.status !== 'Remaining' || Math.abs(Number(p.amount) - amount) > 0.001) break;
    covered.push(p);
  }
  const left = unpaid.filter((p) => !covered.includes(p));
  const firstCovered = covered[0];
  // Razorpay needs a future start; a due date already passed means the first charge happens on approval.
  const due = Date.parse(String(firstCovered.payment_date).slice(0, 10) + 'T10:00:00+05:30');
  const start_at = Number.isFinite(due) && due > now + 3600_000 ? Math.floor(due / 1000) : null;
  if (amount < 1) return { error: 'Razorpay needs an installment amount of at least ₹1.' };
  return {
    amount,
    addon,
    count: covered.length,
    first_installment: firstCovered.payment_number,
    last_installment: covered[covered.length - 1].payment_number,
    start_at,
    first_due: String(firstCovered.payment_date).slice(0, 10),
    left: left.map((p) => ({ payment_number: p.payment_number, amount: Number(p.amount) })),
    name: `${plan.product_name || 'Installment'} - ${plan.customer_name || ''}`.slice(0, 80),
  };
}

/** The subscription details kept on a plan. */
export function subscriptionFields(sub: any) {
  return {
    subscription_id: sub.id,
    plan_id: sub.plan_id,
    status: sub.status,
    total_count: Number(sub.total_count) || 0,
    paid_count: Number(sub.paid_count) || 0,
    remaining_count: Number(sub.remaining_count) || 0,
    charge_at: sub.charge_at || null,
    current_end: sub.current_end || null,
    ended_at: sub.ended_at || null,
    short_url: sub.short_url || '',
    ...(sub.payment_method ? { payment_method: sub.payment_method } : {}),
    synced_at: new Date().toISOString(),
  };
}

/** Updates the Razorpay details on a plan and adds an AutoPay history entry when given. */
export function updatePlan(shop: Shop, emiId: string, patch: Record<string, any>, entry?: { by: string; note: string; role?: string }) {
  const plan = shop.store.emis?.[emiId];
  if (!plan) throw new Error('Installment plan not loaded');
  const razorpay = { ...(plan.razorpay || {}), ...patch };
  for (const key of Object.keys(razorpay)) if (razorpay[key] === undefined) delete razorpay[key];
  const next: any = { ...plan, razorpay, updated_at: new Date().toISOString() };
  if (razorpay.subscription_id) { next.subscription_id = razorpay.subscription_id; next.plan_id = razorpay.plan_id || plan.plan_id || ''; }
  if (entry) next.history = [...(plan.history || []), { id: randomUUID(), at: new Date().toISOString(), action: 'autopay', by: entry.by, by_id: entry.by === 'Razorpay' ? 'razorpay' : '', role: entry.role || '', note: entry.note }].slice(-100);
  shop.store.emis[emiId] = next;
}

/**
 * Records Razorpay charges on a plan. Each charge pays the next unpaid
 * installment from the first one the subscription covers. An installment
 * already marked paid by "Mandate" without a Razorpay reference (entered by
 * hand before linking) is matched to the charge instead of paying another one.
 * Installments paid in cash are skipped, so a double payment shows as an
 * advance on the next installment. Charges already recorded are ignored.
 */
export async function applyCharges(shop: Shop, emiId: string, charges: Charge[]) {
  const applied: any[] = [], skipped: string[] = [], problems: string[] = [];
  for (const charge of [...charges].sort((a, b) => a.paid_at - b.paid_at)) {
    const { plan, payments } = await loadPlan(shop, emiId);
    if (payments.some((p) => p.reference_id === charge.payment_id)) { skipped.push(charge.payment_id); continue; }
    const first = Number(plan.razorpay?.first_installment) || 1;
    const target = payments.find((p) => p.payment_number >= first && (p.status === 'Remaining' || (p.status === 'Done' && p.mode === 'Mandate' && !isRazorpayRef(p.reference_id))));
    if (!target) {
      problems.push(`Razorpay charged ${rupees(charge.amount)} (${charge.payment_id}) on ${istDay(charge.paid_at)} but every installment is already paid. Refund it in Razorpay or check this plan.`);
      continue;
    }
    // Late fees added to this subscription's next charge are paid by the charge that includes them.
    const fees = payments.filter((p) => p.late_fee_status === 'due' && p.late_fee_autopay?.addon_id && p.late_fee_autopay.subscription_id === plan.razorpay?.subscription_id);
    const feeTotal = round2(fees.reduce((n, p) => n + Number(p.late_fee || 0), 0));
    const withFees = fees.length > 0 && Math.abs(Number(target.amount) + feeTotal - charge.amount) <= 0.01;
    const differs = Math.abs(Number(target.amount) + (withFees ? feeTotal : 0) - charge.amount) > 0.01;
    const note = target.status === 'Done'
      ? 'Matched to Razorpay AutoPay charge'
      : `Razorpay AutoPay${charge.method ? ' · ' + charge.method : ''}${differs ? ` · charged ${rupees(charge.amount)}` : ''}`;
    await shop.request('PUT', `/payments/${target.id}`, {
      status: 'Done',
      payment_date: target.payment_date,
      mode: 'Mandate',
      reference_id: charge.payment_id,
      received_at: target.status === 'Done' ? target.received_at || istDay(charge.paid_at) : istDay(charge.paid_at),
      notes: note,
    });
    if (withFees) for (const fee of fees)
      await shop.request('PUT', `/payments/${fee.id}/late-fee`, { action: 'paid', mode: 'Mandate', reference_id: charge.payment_id, received_at: istDay(charge.paid_at) });
    if (differs) problems.push(`Installment ${target.payment_number} is ${rupees(target.amount)} but Razorpay charged ${rupees(charge.amount)} (${charge.payment_id}).`);
    applied.push({ payment_number: target.payment_number, payment_id: charge.payment_id, matched: target.status === 'Done', ...(withFees ? { late_fees: fees.map((f) => f.payment_number) } : {}) });
  }
  // A plan not linked to an invoice is marked Completed here, as the web app does after the last payment.
  const { plan, payments } = await loadPlan(shop, emiId);
  if (applied.length && !plan.invoice_id && payments.length && payments.every((p) => p.status === 'Done') && !['Completed', 'Defaulted'].includes(plan.subscription_status))
    await shop.request('PUT', `/emis/${emiId}`, { subscription_status: 'Completed', change_reason: 'All installments paid by Razorpay AutoPay' });
  return { applied, skipped, problems };
}

const EVENT_NOTES: Record<string, string> = {
  'subscription.authenticated': 'Customer approved the AutoPay mandate',
  'subscription.activated': 'AutoPay is active',
  'subscription.pending': 'A Razorpay charge failed; Razorpay will retry',
  'subscription.halted': 'AutoPay stopped after repeated failed charges',
  'subscription.cancelled': 'AutoPay subscription cancelled',
  'subscription.completed': 'AutoPay subscription completed',
  'subscription.paused': 'AutoPay paused',
  'subscription.resumed': 'AutoPay resumed',
};
const ATTENTION: Record<string, string> = {
  'subscription.pending': 'The last Razorpay charge failed. Razorpay is retrying; call the customer if it keeps failing.',
  'subscription.halted': 'Razorpay stopped charging after repeated failures. Collect at the shop or send a new AutoPay link.',
};

/** Applies one verified Razorpay webhook event. Returns what happened, for the log. */
export async function handleEvent(shop: Shop, event: any) {
  if (event?.event === 'payment_link.paid') return applyLinkPayment(shop, event.payload?.payment_link?.entity, event.payload?.payment?.entity);
  if (event?.event === 'invoice.paid') return applyInvoicePaid(shop, event.payload?.invoice?.entity, event.payload?.payment?.entity);
  const sub = event?.payload?.subscription?.entity;
  if (!sub?.id) return { ignored: 'not a subscription event' };
  const byId = await shop.query('emis', 'subscription_id', sub.id);
  const plan = byId.find((p) => p.razorpay?.subscription_id === sub.id) || byId[0];
  if (!plan) return { ignored: `no plan is linked to ${sub.id}` };
  const name = String(event.event || '');
  const fields: any = { ...subscriptionFields(sub), last_event: name, last_event_at: new Date((Number(event.created_at) || Date.now() / 1000) * 1000).toISOString() };
  if (ATTENTION[name]) fields.attention = ATTENTION[name];
  else if (['subscription.charged', 'subscription.activated', 'subscription.resumed', 'subscription.completed'].includes(name)) fields.attention = undefined;
  updatePlan(shop, plan.id, fields, EVENT_NOTES[name] ? { by: 'Razorpay', note: EVENT_NOTES[name] } : undefined);
  let result: any = { plan: plan.id, event: name };
  const payment = event?.payload?.payment?.entity;
  if (name === 'subscription.charged' && payment?.id && payment.status === 'captured') {
    if (payment.method && !sub.payment_method) updatePlan(shop, plan.id, { payment_method: payment.method });
    result = { ...result, ...(await applyCharges(shop, plan.id, [{ payment_id: payment.id, amount: Number(payment.amount) / 100, paid_at: Number(payment.created_at), method: payment.method }])) };
    if (result.problems?.length) updatePlan(shop, plan.id, { attention: result.problems.join(' ') });
  }
  return result;
}

/** Paid subscription invoices as charges. Tiny amounts are mandate checks, not installments. */
export function chargesFromInvoices(invoices: any[]): Charge[] {
  return invoices
    .filter((inv) => inv.status === 'paid' && inv.payment_id && Number(inv.amount_paid ?? inv.amount) >= 1000)
    .map((inv) => ({ payment_id: inv.payment_id, amount: Number(inv.amount_paid ?? inv.amount) / 100, paid_at: Number(inv.paid_at || inv.issued_at || inv.created_at) }));
}

/**
 * A subscription invoice paid, by an automatic charge or by the customer from
 * the invoice's own link after a failed charge. Recorded like a charge, so a
 * payment already recorded from subscription.charged is not counted again.
 */
export async function applyInvoicePaid(shop: Shop, invoice: any, payment: any) {
  if (!invoice?.subscription_id) return { ignored: 'not a subscription invoice' };
  const plan = (await shop.query('emis', 'subscription_id', invoice.subscription_id))[0];
  if (!plan) return { ignored: `no plan is linked to ${invoice.subscription_id}` };
  const charges = chargesFromInvoices([{ ...invoice, status: 'paid', payment_id: invoice.payment_id || payment?.id }]).map((c) => ({ ...c, method: payment?.method }));
  const result = await applyCharges(shop, plan.id, charges);
  if (result.problems.length) updatePlan(shop, plan.id, { attention: result.problems.join(' ') });
  closeInvoiceLinks(shop, plan.id, invoice.id, invoice.payment_id || payment?.id);
  return { plan: plan.id, event: 'invoice.paid', ...result };
}

/** Marks an installment's link to a subscription invoice as paid. */
export function closeInvoiceLinks(shop: Shop, emiId: string, invoiceId: string, paymentId: string) {
  for (const p of Object.values<any>(shop.store.payments || {}))
    if (p?.emi_id === emiId && p.pay_link?.kind === 'invoice' && p.pay_link.id === invoiceId && p.pay_link.status !== 'paid')
      updatePayment(shop, p.id, { pay_link: { ...p.pay_link, status: 'paid', payment_id: paymentId || '', paid_at: new Date().toISOString() } });
}

/**
 * A payment link made by the app was paid. Its notes say which installment it
 * is for and whether it includes the installment and a late fee. Anything that
 * was already paid another way is kept on the installment as a problem to refund.
 */
export async function applyLinkPayment(shop: Shop, link: any, payment: any) {
  const notes = link?.notes || {};
  const emiId = String(notes.emi_id || ''), paymentId = String(notes.payment_id || '');
  if (!emiId || !paymentId || !payment?.id) return { ignored: 'payment link not made by the app' };
  const plan = await shop.loadDoc('emis', emiId);
  if (!plan) return { ignored: `plan ${emiId} not found` };
  const payments = await shop.query('payments', 'emi_id', emiId);
  if (payments.some((p) => p.reference_id === payment.id || p.late_fee_reference === payment.id)) return { skipped: payment.id };
  const target = payments.find((p) => p.id === paymentId);
  if (!target) return { ignored: `installment ${paymentId} not found` };
  const paid = Number(payment.amount) / 100, fee = Number(notes.late_fee) || 0, day = istDay(Number(payment.created_at) || Date.now() / 1000);
  const mode = modeOfMethod(payment.method), via = `Razorpay payment link${payment.method ? ' · ' + payment.method : ''}`;
  const applied: string[] = [], problems: string[] = [];
  if (notes.installment === '1') {
    if (target.status === 'Remaining') {
      await shop.request('PUT', `/payments/${target.id}`, { status: 'Done', payment_date: target.payment_date, mode, reference_id: payment.id, received_at: day, notes: via });
      applied.push('installment');
    } else problems.push(`EMI ${target.payment_number} was already paid before the customer paid the link.`);
  }
  if (fee > 0) {
    if (target.late_fee_status === 'due' && !target.late_fee_autopay?.addon_id) {
      await shop.request('PUT', `/payments/${target.id}/late-fee`, { action: 'paid', mode, reference_id: payment.id, received_at: day });
      applied.push('late fee');
    } else problems.push(`The ${rupees(fee)} late fee was no longer due.`);
  }
  const problem = problems.length ? `Customer paid ${rupees(paid)} by payment link (${payment.id}) on ${day}. ${problems.join(' ')} Refund the extra in Razorpay or keep it as an advance.` : '';
  const current = shop.store.payments[target.id];
  updatePayment(shop, target.id, { pay_link: { ...(current.pay_link || {}), status: 'paid', payment_id: payment.id, paid_at: new Date().toISOString(), ...(problem ? { problem } : {}) } },
    problem ? { action: 'link', by: 'Razorpay', note: problem, amount: paid, reference: payment.id } : undefined);
  return { plan: emiId, event: 'payment_link.paid', applied, problems };
}
