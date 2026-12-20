// The AutoPay actions the web app can ask for. Razorpay is always called
// outside the shop transaction, because a transaction can run more than once.
import type { Actor, Shop } from './shop.js';
import type { Razorpay } from './razorpayApi.js';
import { ACTIVE, applyCharges, applyLinkPayment, chargesFromInvoices, closeInvoiceLinks, coverage, loadPlan, subscriptionFields, updatePayment, updatePlan } from './razorpayCore.js';

export class ActionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export interface ActionContext {
  actor: Actor;
  razorpay: Razorpay | null;
  run<T>(action: string, work: (shop: Shop) => Promise<T>): Promise<T>;
}

const MANAGE = ['create', 'prepare', 'attach', 'discard', 'link', 'pause', 'resume', 'cancel', 'list', 'unlink', 'latefee_autopay', 'latefee_autopay_remove'];
const rupees = (n: number) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const ATTENTION_BY_STATUS: Record<string, string> = {
  pending: 'The last Razorpay charge failed. Razorpay is retrying; call the customer if it keeps failing.',
  halted: 'Razorpay stopped charging after repeated failures. Collect at the shop or send a new AutoPay link.',
};

export async function runAction(ctx: ActionContext, action: string, data: any = {}) {
  const { actor } = ctx;
  if (MANAGE.includes(action) && !['owner', 'manager'].includes(actor.role)) throw new ActionError(403, 'Only the owner or a manager can change AutoPay.');
  if (action === 'unlink' && actor.role !== 'owner') throw new ActionError(403, 'Only the owner can unlink AutoPay.');
  if (action === 'status') return { configured: !!ctx.razorpay, mode: ctx.razorpay?.mode || null };
  const emiId = String(data.emi_id || '');
  if (action === 'preview') return ctx.run('GET /razorpay/preview', async (shop) => {
    const { plan, payments } = await loadPlan(shop, emiId);
    return { coverage: coverage(plan, payments), razorpay: plan.razorpay || null };
  });
  const rp = ctx.razorpay;
  if (!rp) throw new ActionError(412, 'Razorpay keys are not set up yet.');
  const entry = (note: string) => ({ by: actor.name, role: actor.role, note });

  if (action.startsWith('paylink') || action.startsWith('latefee_')) return installmentAction(ctx, rp, action, emiId, String(data.payment_id || ''), data);

  if (action === 'list') {
    const page = await rp.listSubscriptions(100);
    const plans = new Map<string, any>();
    const subs = page.items || [];
    for (const sub of subs) if (sub.plan_id && !plans.has(sub.plan_id) && plans.size < 50) plans.set(sub.plan_id, await rp.getPlan(sub.plan_id).catch(() => null));
    const linked = await ctx.run('GET /razorpay/list', async (shop) => {
      const out: Record<string, any> = {};
      for (const sub of subs) {
        const plan = (await shop.query('emis', 'subscription_id', sub.id))[0];
        if (plan) out[sub.id] = { emi_id: plan.id, customer_name: plan.customer_name, product_name: plan.product_name };
      }
      return out;
    });
    return {
      mode: rp.mode,
      items: subs.map((sub: any) => ({
        ...subscriptionFields(sub),
        created_at: sub.created_at,
        amount: plans.get(sub.plan_id)?.item?.amount ? plans.get(sub.plan_id).item.amount / 100 : null,
        plan_name: plans.get(sub.plan_id)?.item?.name || '',
        notes: sub.notes || {},
        linked: linked[sub.id] || null,
      })),
    };
  }

  // Creates the Razorpay plan and subscription for a coverage; notes tie it to the shop plan id.
  const startSubscription = async (planId: string, cov: any, mobile: string) => {
    const rpPlan = await rp.createPlan(cov.amount!, cov.name!, { emi_id: planId });
    return rp.createSubscription({
      plan_id: rpPlan.id,
      total_count: cov.count,
      quantity: 1,
      customer_notify: 1,
      ...(cov.start_at ? { start_at: cov.start_at } : {}),
      ...(cov.addon && cov.addon > 0 ? { addons: [{ item: { name: `EMI ${cov.first_installment} rounding`, amount: Math.round(cov.addon * 100), currency: 'INR' } }] } : {}),
      ...(data.notify && mobile.length === 10 ? { notify_info: { notify_phone: mobile } } : {}),
      notes: { emi_id: planId, customer: String(cov.customer || '').slice(0, 200), installments: `${cov.first_installment}-${cov.last_installment}` },
    });
  };
  // Stores a subscription on a saved plan.
  const saveSubscription = async (planId: string, sub: any, cov: any, note: string) => {
    try {
      await ctx.run('POST /razorpay/create', async (shop) => {
        await loadPlan(shop, planId);
        updatePlan(shop, planId, { ...subscriptionFields(sub), first_installment: cov.first_installment, mode: rp.mode, linked_at: new Date().toISOString(), linked_by: actor.name, attention: undefined }, entry(note));
      });
    } catch (error: any) {
      throw new ActionError(500, `Razorpay subscription ${sub.id} was created but could not be saved on the plan (${error.message}). Use "Link existing subscription" with this ID.`);
    }
  };
  const describe = (sub: any, cov: any) => `AutoPay subscription ${sub.id} created: ${cov.count} charges of ₹${cov.amount} for EMI ${cov.first_installment}–${cov.last_installment}`;

  if (action === 'create') {
    const { plan, cov, mobile } = await ctx.run('GET /razorpay/create', async (shop) => {
      const { plan, payments } = await loadPlan(shop, emiId);
      const customer = plan.customer_id ? await shop.loadDoc('customers', plan.customer_id) : null;
      return { plan, cov: coverage(plan, payments), mobile: String(customer?.mobile || '').replace(/\D/g, '').slice(-10) };
    });
    if (plan.razorpay?.subscription_id && ACTIVE.includes(plan.razorpay.status)) throw new ActionError(409, 'This plan already has an AutoPay subscription. Cancel or unlink it first.');
    if ('error' in cov) throw new ActionError(409, cov.error!);
    const sub = await startSubscription(emiId, { ...cov, customer: plan.customer_name }, mobile);
    await saveSubscription(emiId, sub, cov, describe(sub, cov));
    return { subscription: subscriptionFields(sub), coverage: cov };
  }

  // Razorpay first, bill second: a new installment bill gets its subscription before it is saved.
  // prepare creates it for the plan id the bill will use; attach stores it once the bill is saved;
  // discard cancels it if the bill is not saved after all.
  if (action === 'prepare') {
    const draft = data.draft || {};
    if (!/^[0-9a-f-]{36}$/i.test(emiId)) throw new ActionError(400, 'Missing plan id for the new bill.');
    const list = (Array.isArray(draft.payments) ? draft.payments : []).map((p: any) => ({ payment_number: Number(p.payment_number), amount: Number(p.amount), payment_date: String(p.payment_date || ''), status: 'Remaining' }));
    if (!list.length) throw new ActionError(400, 'The bill has no installments.');
    const mobile = await ctx.run('GET /razorpay/prepare', async (shop) => {
      if (await shop.loadDoc('emis', emiId)) throw new ActionError(409, 'This bill is already saved. Set up AutoPay from the invoice.');
      const customer = draft.customer_id ? await shop.loadDoc('customers', String(draft.customer_id)) : null;
      return String(customer?.mobile || '').replace(/\D/g, '').slice(-10);
    });
    const cov = coverage({ product_name: draft.product_name, customer_name: draft.customer_name }, list);
    if ('error' in cov) throw new ActionError(409, cov.error!);
    const sub = await startSubscription(emiId, { ...cov, customer: draft.customer_name }, mobile);
    return { subscription: subscriptionFields(sub), coverage: cov };
  }
  if (action === 'attach' || action === 'discard') {
    const subscriptionId = String(data.subscription_id || '');
    if (!/^sub_[A-Za-z0-9]+$/.test(subscriptionId)) throw new ActionError(400, 'Missing Razorpay subscription id.');
    const sub = await rp.getSubscription(subscriptionId);
    if (String(sub.notes?.emi_id || '') !== emiId) throw new ActionError(409, `${subscriptionId} was not made for this bill.`);
    if (action === 'discard') {
      const saved = await ctx.run('GET /razorpay/discard', async (shop) => shop.loadDoc('emis', emiId));
      if (saved) throw new ActionError(409, 'This bill is saved. Cancel AutoPay from the invoice instead.');
      if (!['cancelled', 'completed', 'expired'].includes(sub.status)) await rp.cancel(subscriptionId, false);
      return { cancelled: true };
    }
    const { plan, cov } = await ctx.run('GET /razorpay/attach', async (shop) => {
      const { plan, payments } = await loadPlan(shop, emiId);
      return { plan, cov: coverage(plan, payments) };
    });
    if (plan.razorpay?.subscription_id === subscriptionId) return { subscription: plan.razorpay, coverage: cov };
    if (plan.razorpay?.subscription_id && ACTIVE.includes(plan.razorpay.status)) throw new ActionError(409, 'This plan already has another AutoPay subscription.');
    if ('error' in cov) throw new ActionError(409, cov.error!);
    await saveSubscription(emiId, sub, cov, describe(sub, cov));
    return { subscription: subscriptionFields(sub), coverage: cov };
  }

  if (action === 'link') {
    const subscriptionId = String(data.subscription_id || '').trim();
    if (!/^sub_[A-Za-z0-9]+$/.test(subscriptionId)) throw new ActionError(400, 'Enter a Razorpay subscription ID starting with sub_.');
    const sub = await rp.getSubscription(subscriptionId);
    const invoices = await rp.invoices(subscriptionId);
    return ctx.run('POST /razorpay/link', async (shop) => {
      const { payments } = await loadPlan(shop, emiId);
      const other = (await shop.query('emis', 'subscription_id', subscriptionId)).find((p) => p.id !== emiId);
      if (other) throw new ActionError(409, `${subscriptionId} is already linked to ${other.customer_name}'s ${other.product_name} plan.`);
      const first = Number(data.first_installment) || Math.max(1, payments.length - Number(sub.total_count || payments.length) + 1);
      if (!Number.isInteger(first) || first < 1 || first > payments.length) throw new ActionError(400, `Choose a first installment between 1 and ${payments.length}.`);
      updatePlan(shop, emiId, { ...subscriptionFields(sub), first_installment: first, mode: rp.mode, linked_at: new Date().toISOString(), linked_by: actor.name, attention: ATTENTION_BY_STATUS[sub.status] },
        entry(`Linked to Razorpay subscription ${subscriptionId} from EMI ${first}`));
      const result = await applyCharges(shop, emiId, chargesFromInvoices(invoices));
      if (result.problems.length) updatePlan(shop, emiId, { attention: result.problems.join(' ') });
      return { subscription: subscriptionFields(sub), ...result };
    });
  }

  const current = await ctx.run('GET /razorpay/plan', async (shop) => (await loadPlan(shop, emiId)).plan.razorpay);
  const subscriptionId = current?.subscription_id;
  if (!subscriptionId) throw new ActionError(409, 'This plan is not linked to a Razorpay subscription.');

  if (action === 'unlink') return ctx.run('POST /razorpay/unlink', async (shop) => {
    await loadPlan(shop, emiId);
    const plan = shop.store.emis[emiId];
    shop.store.emis[emiId] = { ...plan, razorpay: { status: 'unlinked', previous_subscription_id: subscriptionId, unlinked_at: new Date().toISOString() }, subscription_id: '', plan_id: '' };
    updatePlan(shop, emiId, {}, entry(`Unlinked from Razorpay subscription ${subscriptionId}. It was not cancelled in Razorpay.`));
    return { unlinked: subscriptionId };
  });

  if (action === 'sync') {
    const [sub, invoices] = await Promise.all([rp.getSubscription(subscriptionId), rp.invoices(subscriptionId)]);
    return ctx.run('POST /razorpay/sync', async (shop) => {
      await loadPlan(shop, emiId);
      updatePlan(shop, emiId, { ...subscriptionFields(sub), attention: ATTENTION_BY_STATUS[sub.status] });
      const result = await applyCharges(shop, emiId, chargesFromInvoices(invoices));
      if (result.problems.length) updatePlan(shop, emiId, { attention: result.problems.join(' ') });
      for (const inv of invoices) if (inv.status === 'paid') closeInvoiceLinks(shop, emiId, inv.id, inv.payment_id);
      return { subscription: subscriptionFields(sub), ...result };
    });
  }

  const changes: Record<string, [() => Promise<any>, string]> = {
    pause: [() => rp.pause(subscriptionId), 'AutoPay paused'],
    resume: [() => rp.resume(subscriptionId), 'AutoPay resumed'],
    cancel: [() => rp.cancel(subscriptionId, !!data.at_cycle_end), data.at_cycle_end ? 'AutoPay will stop at the end of the current cycle' : 'AutoPay cancelled'],
  };
  if (!changes[action]) throw new ActionError(400, 'Unknown AutoPay action');
  const sub = await changes[action][0]();
  return ctx.run(`POST /razorpay/${action}`, async (shop) => {
    await loadPlan(shop, emiId);
    updatePlan(shop, emiId, { ...subscriptionFields(sub), attention: ATTENTION_BY_STATUS[sub.status] }, entry(changes[action][1]));
    return { subscription: subscriptionFields(sub) };
  });
}

const OPEN_INVOICE = ['issued', 'partially_paid'];
const FAILED = ['pending', 'halted'];

/** Payment links and AutoPay late fees for one installment. */
async function installmentAction(ctx: ActionContext, rp: NonNullable<ActionContext['razorpay']>, action: string, emiId: string, paymentId: string, data: any) {
  const { actor } = ctx;
  const entry = (note: string, extra: Record<string, any> = {}) => ({ action: action.startsWith('paylink') ? 'link' : 'late_fee', by: actor.name, role: actor.role, note, ...extra });
  const read = () => ctx.run('GET /razorpay/installment', async (shop) => {
    const { plan, payments } = await loadPlan(shop, emiId);
    const target = payments.find((p) => p.id === paymentId);
    if (!target) throw new ActionError(404, 'Installment not found');
    const customer = plan.customer_id ? await shop.loadDoc('customers', plan.customer_id) : null;
    return { plan, target, mobile: String(customer?.mobile || '').replace(/\D/g, '').slice(-10) };
  });
  const save = (name: string, patch: Record<string, any>, note?: string, extra?: Record<string, any>) => ctx.run(`POST /razorpay/${name}`, async (shop) => {
    await loadPlan(shop, emiId);
    updatePayment(shop, paymentId, patch, note ? entry(note, extra) : undefined);
  });
  const { plan, target, mobile } = await read();
  const sub = plan.razorpay?.subscription_id ? plan.razorpay : null;
  const link = target.pay_link;

  if (action === 'paylink') {
    const installment = target.status === 'Remaining';
    const feeDue = target.late_fee_status === 'due' && !target.late_fee_autopay?.addon_id ? Number(target.late_fee) || 0 : 0;
    const fee = data.include_late_fee ? feeDue : 0;
    // After a failed AutoPay charge, Razorpay's own invoice link settles that charge, so Razorpay stops retrying it.
    if (installment && sub && FAILED.includes(String(sub.status)) && target.payment_number >= (Number(sub.first_installment) || 1)) {
      const due = (await rp.invoices(sub.subscription_id))
        .filter((inv: any) => OPEN_INVOICE.includes(inv.status) && Number(inv.amount_due) >= 100 && inv.short_url)
        .sort((a: any, b: any) => Number(a.billing_start || a.created_at) - Number(b.billing_start || b.created_at))[0];
      if (due) {
        const amount = Number(due.amount_due) / 100;
        const pay_link = { kind: 'invoice', id: due.id, url: due.short_url, amount, late_fee: 0, installment: true, status: 'created', created_at: new Date().toISOString(), by: actor.name };
        await save('paylink', { pay_link }, `Shared the failed AutoPay charge's Razorpay link (${rupees(amount)})`, { amount, reference: due.id });
        return { pay_link, mobile, late_fee_separate: fee > 0 };
      }
    }
    const amount = Math.round(((installment ? Number(target.amount) : 0) + fee) * 100) / 100;
    if (amount < 1) throw new ActionError(409, installment ? 'Razorpay needs at least ₹1.' : 'Nothing is due on this installment.');
    if (link?.kind === 'link' && link.status === 'created' && Math.abs(Number(link.amount) - amount) < 0.005 && !data.fresh) return { pay_link: link, mobile, reused: true };
    if (link?.status === 'created' && link.kind === 'link') await rp.cancelPaymentLink(link.id).catch(() => null);
    const sms = !!data.notify && mobile.length === 10;
    const product = String(plan.product_name || 'Installment');
    const body = {
      amount: Math.round(amount * 100),
      currency: 'INR',
      description: `${product} - ${installment ? `EMI ${target.payment_number}` : `EMI ${target.payment_number} late fee`}${installment && fee ? ` + late fee ${rupees(fee)}` : ''}`.slice(0, 200),
      reference_id: `E${target.payment_number}-${paymentId.replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}-${Date.now().toString(36)}`.slice(0, 40),
      customer: { name: String(plan.customer_name || 'Customer').slice(0, 100), ...(mobile.length === 10 ? { contact: '+91' + mobile } : {}) },
      notify: { sms, email: false },
      reminder_enable: true,
      notes: { emi_id: emiId, payment_id: paymentId, installment: installment ? '1' : '0', late_fee: String(fee), customer: String(plan.customer_name || '').slice(0, 200) },
    };
    // Razorpay refuses some mobile numbers (for example repeated digits); the link is then made without one.
    let contactRejected = false;
    const created = await rp.createPaymentLink(body).catch(async (error: any) => {
      if (!body.customer.contact || !/contact/i.test(String(error?.message))) throw error;
      contactRejected = true;
      return rp.createPaymentLink({ ...body, customer: { name: body.customer.name }, notify: { sms: false, email: false } });
    });
    const pay_link = { kind: 'link', id: created.id, url: created.short_url, amount, late_fee: fee, installment, status: created.status || 'created', created_at: new Date().toISOString(), by: actor.name };
    await save('paylink', { pay_link }, `Payment link ${rupees(amount)} created${fee ? ` (includes late fee ${rupees(fee)})` : ''}${sms && !contactRejected ? ', sent by Razorpay SMS' : ''}`, { amount, reference: created.id });
    return { pay_link, mobile, ...(contactRejected ? { contact_rejected: true } : {}) };
  }

  if (action === 'paylink_cancel') {
    if (!link || link.status !== 'created') throw new ActionError(409, 'There is no open payment link on this installment.');
    if (link.kind === 'link') await rp.cancelPaymentLink(link.id);
    await save('paylink_cancel', { pay_link: { ...link, status: 'cancelled' } }, link.kind === 'link' ? 'Payment link cancelled' : 'Stopped tracking the AutoPay charge link');
    return { pay_link: { ...link, status: 'cancelled' } };
  }

  if (action === 'paylink_check') {
    if (!link) throw new ActionError(409, 'There is no payment link on this installment.');
    if (link.kind === 'invoice') {
      if (!sub) throw new ActionError(409, 'This plan is no longer linked to Razorpay.');
      const invoices = await rp.invoices(sub.subscription_id);
      return ctx.run('POST /razorpay/paylink_check', async (shop) => {
        await loadPlan(shop, emiId);
        const result = await applyCharges(shop, emiId, chargesFromInvoices(invoices));
        if (result.problems.length) updatePlan(shop, emiId, { attention: result.problems.join(' ') });
        for (const inv of invoices) if (inv.status === 'paid') closeInvoiceLinks(shop, emiId, inv.id, inv.payment_id);
        return { pay_link: shop.store.payments[paymentId].pay_link, ...result };
      });
    }
    const remote = await rp.getPaymentLink(link.id);
    return ctx.run('POST /razorpay/paylink_check', async (shop) => {
      await loadPlan(shop, emiId);
      const paid = (remote.payments || []).filter((p: any) => p.status === 'captured');
      let result: any = {};
      for (const p of paid) result = await applyLinkPayment(shop, remote, { id: p.payment_id, amount: p.amount, method: p.method, created_at: p.created_at });
      const current = shop.store.payments[paymentId].pay_link || link;
      if (!paid.length && remote.status && remote.status !== current.status) updatePayment(shop, paymentId, { pay_link: { ...current, status: remote.status } });
      return { pay_link: shop.store.payments[paymentId].pay_link, status: remote.status, ...result };
    });
  }

  if (action === 'latefee_autopay') {
    if (target.late_fee_status !== 'due') throw new ActionError(409, 'Add a late fee to this installment first.');
    if (target.late_fee_autopay?.addon_id) throw new ActionError(409, 'This late fee is already on the next AutoPay charge.');
    if (!sub || !['active', 'authenticated', 'pending'].includes(String(sub.status))) throw new ActionError(409, 'AutoPay must be active to add a late fee to its next charge.');
    const fee = Number(target.late_fee);
    const addon = await rp.createAddon(sub.subscription_id, `Late fee EMI ${target.payment_number}`.slice(0, 50), fee);
    const late_fee_autopay = { addon_id: addon.id, subscription_id: sub.subscription_id, added_at: new Date().toISOString(), by: actor.name };
    await save('latefee_autopay', { late_fee_autopay }, `Late fee ${rupees(fee)} added to the next AutoPay charge`, { amount: fee, reference: addon.id });
    return { late_fee_autopay };
  }

  if (action === 'latefee_autopay_remove') {
    const addonId = target.late_fee_autopay?.addon_id;
    if (!addonId || target.late_fee_status !== 'due') throw new ActionError(409, 'This late fee is not waiting on AutoPay.');
    try { await rp.deleteAddon(addonId); }
    catch (error: any) { throw new ActionError(409, `Razorpay could not remove it, probably because it is already on a charge (${error.message}).`); }
    await save('latefee_autopay_remove', { late_fee_autopay: null }, 'Late fee taken off the next AutoPay charge', { amount: Number(target.late_fee), reference: addonId });
    return { removed: addonId };
  }
  throw new ActionError(400, 'Unknown installment action');
}
