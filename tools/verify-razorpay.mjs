// Razorpay AutoPay: subscription coverage, creating and linking subscriptions,
// webhook charges paying installments (with duplicates, cash in between,
// overflow, completion, invoice-linked plans), failures, pause/cancel/unlink,
// role checks and webhook signatures. In-memory records and a fake Razorpay only.
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createStage, makeShop, diffStore } from '../functions/src/shop.ts';
import { runAction } from '../functions/src/actions.ts';
import { coverage, handleEvent, verifySignature, chargesFromInvoices, loadPlan } from '../functions/src/razorpayCore.ts';

let db = {};
const audits = [];
const pick = (name, filter) => Object.fromEntries(Object.entries(db[name] || {}).filter(([, r]) => filter(r)).map(([k, r]) => [k, structuredClone(r)]));
async function run(actor, action, work) {
  const stage = createStage({ all: async (n) => pick(n, () => true), where: async (n, f, v) => pick(n, (r) => r[f] === v), one: async (n, id) => structuredClone(db[n]?.[id]) }, {});
  const result = await work(makeShop(stage, actor));
  const { writes, paths } = diffStore(stage.store, stage.before);
  for (const w of writes) { db[w.name] ||= {}; if (w.value === undefined) delete db[w.name][w.id]; else db[w.name][w.id] = structuredClone(w.value); }
  if (writes.length) audits.push({ action, staff: actor.name, paths });
  return result;
}
const owner = { id: 'owner', name: 'Owner', role: 'owner' }, cashier = { id: 'c1', name: 'Cashier', role: 'cashier' }, rzp = { id: 'razorpay', name: 'Razorpay', role: 'owner' };
const as = (actor) => (action, work) => run(actor, action, work);
const shopCall = (method, url, body) => run(owner, method + ' ' + url, (shop) => shop.request(method, url, body));

// A fake Razorpay that remembers what it was asked.
const calls = [];
const subs = {};
const invoices = {};
const fake = {
  mode: 'test',
  createPlan: async (amount, name, notes) => (calls.push(['plan', amount, name, notes]), { id: 'plan_T1', item: { amount: amount * 100, name } }),
  getPlan: async (id) => ({ id, item: { amount: 250000, name: 'Fridge EMI' } }),
  createSubscription: async (body) => { calls.push(['subscription', body]); const sub = { id: Object.keys(subs).some((k) => k.startsWith('sub_NEW')) ? 'sub_NEW' + (Object.keys(subs).length + 1) : 'sub_NEW1', plan_id: body.plan_id, status: 'created', total_count: body.total_count, paid_count: 0, remaining_count: body.total_count, short_url: 'https://rzp.io/i/abc', notes: body.notes }; subs[sub.id] = sub; return sub; },
  getSubscription: async (id) => { if (!subs[id]) throw Object.assign(new Error('Razorpay: The id provided does not exist'), { status: 400 }); return subs[id]; },
  listSubscriptions: async () => ({ items: Object.values(subs) }),
  invoices: async (id) => invoices[id] || [],
  cancel: async (id, end) => (calls.push(['cancel', id, end]), { ...subs[id], status: end ? 'active' : 'cancelled' }),
  pause: async (id) => ({ ...subs[id], status: 'paused' }),
  resume: async (id) => ({ ...subs[id], status: 'active' }),
  createAddon: async (id, name, amount) => (calls.push(['addon', id, name, amount]), { id: 'ao_' + calls.length, item: { name, amount: amount * 100 } }),
  deleteAddon: async (id) => { calls.push(['addon-delete', id]); if (id === 'ao_billed') throw new Error('Razorpay: addon already invoiced'); return {}; },
  createPaymentLink: async (body) => { if (body.customer.contact === '+919999999999') throw new Error('Razorpay: Recurring digits in customer contact are disallowed'); calls.push(['link', body]); const l = { id: 'plink_' + calls.length, short_url: 'https://rzp.io/rzp/' + calls.length, status: 'created', amount: body.amount, notes: body.notes, payments: null }; links[l.id] = l; return l; },
  getPaymentLink: async (id) => links[id],
  cancelPaymentLink: async (id) => (calls.push(['link-cancel', id]), { ...links[id], status: 'cancelled' }),
};
const links = {};
const ctx = (actor) => ({ actor, razorpay: fake, run: as(actor) });
const charged = (sub, payId, rupees, when, extra = {}) => ({ event: 'subscription.charged', created_at: when, payload: { subscription: { entity: { ...sub, status: 'active', ...extra } }, payment: { entity: { id: payId, amount: rupees * 100, created_at: when, status: 'captured', method: 'upi' } } } });
const webhook = (event) => run(rzp, 'POST /razorpay/webhook/' + event.event, (shop) => handleEvent(shop, event));
const unix = (day) => Math.floor(Date.parse(day + 'T11:00:00+05:30') / 1000);
const paymentsOf = (emiId) => Object.values(db.payments).filter((p) => p.emi_id === emiId).sort((a, b) => a.payment_number - b.payment_number);

const customer = await shopCall('POST', '/customers', { name: 'Meena', mobile: '98111 22233' });
const plan = await shopCall('POST', '/emis', { customer_id: customer.id, product_name: 'Fridge', product_price: 20000, amount: 20000, emi_amount: 2500, total_emis: 8, emi_date: 5, emi_start_date: '2026-06-05' });

// Coverage: all eight equal installments, first charge on the first due date.
{
  const cov = await run(owner, 'GET', async (shop) => { const { plan: p, payments } = await loadPlan(shop, plan.id); return coverage(p, payments, Date.parse('2026-05-01T10:00:00+05:30')); });
  assert.deepEqual([cov.count, cov.first_installment, cov.last_installment, cov.amount], [8, 1, 8, 2500]);
  assert.equal(cov.start_at, unix('2026-06-05') - 3600);
  const past = await run(owner, 'GET', async (shop) => { const { plan: p, payments } = await loadPlan(shop, plan.id); return coverage(p, payments, Date.parse('2026-07-01T10:00:00+05:30')); });
  assert.equal(past.start_at, null, 'a due date already passed is charged on approval');
  console.log('Coverage: equal unpaid installments, first charge on the first due date (or on approval if past).');
}

// Only the owner or a manager can set up AutoPay.
await assert.rejects(runAction(ctx(cashier), 'create', { emi_id: plan.id }), /owner or a manager/);
assert.deepEqual(await runAction({ ...ctx(cashier), razorpay: null }, 'status'), { configured: false, mode: null });

// Creating a subscription.
const created = await runAction(ctx(owner), 'create', { emi_id: plan.id, notify: true });
const [, subBody] = calls.find((c) => c[0] === 'subscription');
assert.equal(calls.find((c) => c[0] === 'plan')[1], 2500);
assert.deepEqual([subBody.total_count, subBody.notify_info.notify_phone, subBody.notes.emi_id, subBody.notes.installments], [8, '9811122233', plan.id, '1-8']);
assert.equal(created.subscription.short_url, 'https://rzp.io/i/abc');
let saved = db.emis[plan.id];
assert.deepEqual([saved.subscription_id, saved.plan_id, saved.razorpay.status, saved.razorpay.first_installment, saved.razorpay.mode], ['sub_NEW1', 'plan_T1', 'created', 1, 'test']);
assert.equal(saved.history.at(-1).action, 'autopay');
assert.equal(audits.at(-1).action, 'POST /razorpay/create');
await assert.rejects(runAction(ctx(owner), 'create', { emi_id: plan.id }), /already has an AutoPay/);
console.log('Create: Razorpay plan + subscription with the right count, start and phone; saved on the plan with history and audit.');

// Webhooks: approval, then charges pay installments in order.
await webhook({ event: 'subscription.authenticated', created_at: unix('2026-06-01'), payload: { subscription: { entity: { ...subs.sub_NEW1, status: 'authenticated' } } } });
assert.equal(db.emis[plan.id].razorpay.status, 'authenticated');
const r1 = await webhook(charged(subs.sub_NEW1, 'pay_1', 2500, unix('2026-06-05'), { paid_count: 1, remaining_count: 7 }));
let pays = paymentsOf(plan.id);
assert.deepEqual([pays[0].status, pays[0].mode, pays[0].reference_id, pays[0].received_by, pays[0].received_at], ['Done', 'Mandate', 'pay_1', 'Razorpay', '2026-06-05']);
assert.equal(pays[0].history.at(-1).by, 'Razorpay');
assert.equal(db.emis[plan.id].razorpay.paid_count, 1);
assert.equal(r1.applied[0].payment_number, 1);
const dup = await webhook(charged(subs.sub_NEW1, 'pay_1', 2500, unix('2026-06-05')));
assert.deepEqual(dup.skipped, ['pay_1']);
assert.equal(paymentsOf(plan.id).filter((p) => p.status === 'Done').length, 1, 'a repeated event pays nothing more');
console.log('Webhook: a charge pays the next installment by Razorpay with its payment ID; repeats are ignored.');

// EMI 2 paid in cash at the shop; the next Razorpay charge counts as EMI 3.
await shopCall('PUT', `/payments/${pays[1].id}`, { status: 'Done', mode: 'Cash', payment_date: pays[1].payment_date });
await webhook(charged(subs.sub_NEW1, 'pay_2', 2500, unix('2026-07-05')));
pays = paymentsOf(plan.id);
assert.deepEqual([pays[1].mode, pays[2].reference_id], ['Cash', 'pay_2']);
// A failed charge is flagged; the next successful charge clears it.
await webhook({ event: 'subscription.pending', created_at: unix('2026-08-05'), payload: { subscription: { entity: { ...subs.sub_NEW1, status: 'pending' } } } });
assert.match(db.emis[plan.id].razorpay.attention, /failed/);
await webhook(charged(subs.sub_NEW1, 'pay_3', 2500, unix('2026-08-07')));
assert.equal(db.emis[plan.id].razorpay.attention, undefined);
console.log('Cash in between: the charge goes to the next unpaid installment. Failed charges are flagged and cleared.');

// Remaining installments, then one charge too many.
for (const [i, day] of [['4', '2026-09-05'], ['5', '2026-10-05'], ['6', '2026-11-05'], ['7', '2026-12-01']]) await webhook(charged(subs.sub_NEW1, 'pay_x' + i, 2500, unix(day)));
assert.equal(db.emis[plan.id].subscription_status, 'Completed');
assert.ok(paymentsOf(plan.id).every((p) => p.status === 'Done'));
const extra = await webhook(charged(subs.sub_NEW1, 'pay_extra', 2500, unix('2026-12-02')));
assert.match(extra.problems[0], /every installment is already paid/);
assert.match(db.emis[plan.id].razorpay.attention, /Refund/);
console.log('Last charge completes the plan; an extra charge is flagged for refund.');

// Linking an existing subscription where staff had marked charges by hand.
const plan2 = await shopCall('POST', '/emis', { customer_id: customer.id, product_name: 'TV', product_price: 12000, amount: 12000, emi_amount: 2000, total_emis: 6, emi_date: 10, emi_start_date: '2026-09-10' });
let p2 = paymentsOf(plan2.id);
for (const p of p2.slice(0, 2)) await shopCall('PUT', `/payments/${p.id}`, { status: 'Done', mode: 'Mandate', payment_date: p.payment_date });
subs.sub_OLD = { id: 'sub_OLD', plan_id: 'plan_OLD', status: 'active', total_count: 6, paid_count: 3, remaining_count: 3, short_url: '' };
invoices.sub_OLD = [
  { status: 'paid', payment_id: 'pay_auth', amount_paid: 500, paid_at: unix('2026-09-01') },
  { status: 'paid', payment_id: 'pay_a', amount_paid: 200000, paid_at: unix('2026-09-10') },
  { status: 'paid', payment_id: 'pay_b', amount_paid: 200000, paid_at: unix('2026-10-10') },
  { status: 'paid', payment_id: 'pay_c', amount_paid: 200000, paid_at: unix('2026-11-10') },
  { status: 'issued', payment_id: null, amount: 200000 },
];
assert.equal(chargesFromInvoices(invoices.sub_OLD).length, 3, 'a small mandate check is not an installment');
await assert.rejects(runAction(ctx(owner), 'link', { emi_id: plan2.id, subscription_id: 'nope' }), /starting with sub_/);
const linked = await runAction(ctx(owner), 'link', { emi_id: plan2.id, subscription_id: 'sub_OLD' });
p2 = paymentsOf(plan2.id);
assert.deepEqual(p2.slice(0, 4).map((p) => [p.status, p.reference_id || '']), [['Done', 'pay_a'], ['Done', 'pay_b'], ['Done', 'pay_c'], ['Remaining', '']]);
assert.deepEqual(linked.applied.map((a) => a.matched), [true, true, false]);
assert.equal(db.emis[plan2.id].razorpay.first_installment, 1);
const plan3 = await shopCall('POST', '/emis', { customer_id: customer.id, product_name: 'Fan', amount: 3000, emi_amount: 1000, total_emis: 3, emi_start_date: '2027-01-01', emi_date: 1 });
await assert.rejects(runAction(ctx(owner), 'link', { emi_id: plan3.id, subscription_id: 'sub_OLD' }), /already linked/);
const again = await runAction(ctx(owner), 'sync', { emi_id: plan2.id });
assert.equal(again.applied.length, 0, 'syncing again records nothing twice');
console.log('Link: charges already marked "Mandate" by hand are matched, not paid twice; new ones are recorded; one subscription per plan.');

// Pause, resume, cancel and unlink.
assert.equal((await runAction(ctx(owner), 'pause', { emi_id: plan2.id })).subscription.status, 'paused');
assert.equal((await runAction(ctx(owner), 'resume', { emi_id: plan2.id })).subscription.status, 'active');
await runAction(ctx(owner), 'cancel', { emi_id: plan2.id, at_cycle_end: true });
assert.deepEqual(calls.at(-1), ['cancel', 'sub_OLD', true]);
await assert.rejects(runAction({ ...ctx({ ...owner, role: 'manager', name: 'Mgr' }) }, 'unlink', { emi_id: plan2.id }), /Only the owner/);
await runAction(ctx(owner), 'unlink', { emi_id: plan2.id });
assert.deepEqual([db.emis[plan2.id].subscription_id, db.emis[plan2.id].razorpay.status], ['', 'unlinked']);
assert.match(db.emis[plan2.id].history.at(-1).note, /not cancelled in Razorpay/);
console.log('Pause, resume, cancel (at cycle end) and unlink work and are written to the plan history.');

// A plan made from an invoice: a Razorpay charge also updates the invoice balance.
const invoice = await shopCall('POST', '/invoices', { customer_id: customer.id, sale_type: 'installment', initial_payment: 18, installment_count: 3, installment_start_date: '2026-10-31', lines: [{ description: 'Mixer', quantity: 1, rate: 118, gst_rate: 18 }] });
const invPlan = invoice.installment_plan_id;
const invCov = await runAction(ctx(owner), 'preview', { emi_id: invPlan });
assert.deepEqual([invCov.coverage.count, invCov.coverage.left.length], [2, 1], 'a different final amount is left for the shop');
subs.sub_INV = { id: 'sub_INV', plan_id: 'plan_INV', status: 'active', total_count: 2, paid_count: 1, remaining_count: 1 };
invoices.sub_INV = [{ status: 'paid', payment_id: 'pay_inv1', amount_paid: 3333, paid_at: unix('2026-10-31') }];
await runAction(ctx(owner), 'link', { emi_id: invPlan, subscription_id: 'sub_INV', first_installment: 1 });
assert.equal(db.invoices[invoice.id].paid_amount, 51.33);
assert.ok(Object.values(db.invoice_payments).some((r) => r.source_payment_id && r.amount === 33.33 && r.mode === 'Mandate'));
console.log('Invoice-linked plan: a Razorpay charge also reduces the invoice balance and adds its receipt.');

// An invoice set to Razorpay AutoPay: rounding goes on the first installment and Razorpay charges it with an add-on.
const apInvoice = await shopCall('POST', '/invoices', { customer_id: customer.id, sale_type: 'installment', initial_payment: 18, installment_count: 3, installment_start_date: '2026-10-31', installment_collection_method: 'Razorpay AutoPay', lines: [{ description: 'Iron', quantity: 1, rate: 118, gst_rate: 18 }] });
const apPlan = apInvoice.installment_plan_id;
assert.deepEqual(paymentsOf(apPlan).map((p) => p.amount), [34, 33, 33]);
assert.equal(db.emis[apPlan].collection_method, 'Razorpay AutoPay');
const apSmall = await shopCall('POST', '/invoices', { customer_id: customer.id, sale_type: 'installment', initial_payment: 18.8, installment_count: 3, installment_start_date: '2026-10-31', installment_collection_method: 'Razorpay AutoPay', lines: [{ description: 'Kettle', quantity: 1, rate: 118, gst_rate: 18 }] });
assert.deepEqual(paymentsOf(apSmall.installment_plan_id).map((p) => p.amount), [35.2, 32, 32], 'a remainder under ₹1 lowers the monthly charge so the add-on is at least ₹1');
const apCov = (await runAction(ctx(owner), 'preview', { emi_id: apPlan })).coverage;
assert.deepEqual([apCov.count, apCov.amount, apCov.addon, apCov.left.length], [3, 33, 1, 0]);
const apCreated = await runAction(ctx(owner), 'create', { emi_id: apPlan, notify: false });
const apBody = calls.filter((c) => c[0] === 'subscription').at(-1)[1];
assert.deepEqual([apBody.total_count, apBody.addons[0].item.amount, apBody.notify_info], [3, 100, undefined]);
const apSub = subs[apCreated.subscription.subscription_id];
const apCharge = await webhook(charged(apSub, 'pay_ap1', 34, unix('2026-10-31')));
assert.deepEqual([apCharge.applied[0].payment_number, apCharge.problems.length], [1, 0], 'the add-on charge matches the first installment exactly');
assert.equal(db.emis[apPlan].razorpay.payment_method, 'upi');
console.log('Invoice with AutoPay: first installment carries the rounding and is charged exactly via an add-on; payment method is learned.');

// A plan or invoice with live AutoPay cannot be deleted, or Razorpay would keep charging.
await assert.rejects(shopCall('DELETE', `/invoices/${apInvoice.id}`), /Cancel AutoPay/);
await assert.rejects(shopCall('DELETE', `/emis/${apPlan}`), /Cancel AutoPay/);
// The payment method can be set on an invoice plan; its amounts still cannot change.
await shopCall('PUT', `/emis/${invPlan}`, { collection_method: 'UPI mandate' });
assert.equal(db.emis[invPlan].collection_method, 'UPI mandate');
assert.equal(db.emis[invPlan].history.at(-1).changes[0].field, 'How customer pays');
await assert.rejects(shopCall('PUT', `/emis/${invPlan}`, { emi_amount: 1 }), /linked to a sales invoice/);
await shopCall('PUT', `/emis/${invPlan}`, { collection_method: 'Not a method' });
assert.equal(db.emis[invPlan].collection_method, '', 'unknown methods are cleared');
console.log('Live AutoPay blocks deleting its plan or invoice; payment method is editable on invoice plans.');

// Webhook signatures.

// Late fees: anyone can add and receive one; only the owner or a manager can undo, waive or remove it.
{
  const lf = await shopCall('POST', '/emis', { customer_id: customer.id, product_name: 'Cooler', product_price: 6000, amount: 6000, emi_amount: 2000, total_emis: 3, emi_date: 5, emi_start_date: '2026-08-05' });
  const [e1, e2, e3] = paymentsOf(lf.id);
  const asCashier = (m, u, b) => run(cashier, m + ' ' + u, (shop) => shop.request(m, u, b));
  await asCashier('PUT', `/payments/${e1.id}/late-fee`, { action: 'set', amount: 100, note: '10 days late' });
  assert.deepEqual([db.payments[e1.id].late_fee, db.payments[e1.id].late_fee_status, db.payments[e1.id].history.at(-1).action, db.payments[e1.id].history.at(-1).by], [100, 'due', 'late_fee', 'Cashier']);
  await assert.rejects(asCashier('PUT', `/payments/${e1.id}/late-fee`, { action: 'waive' }), /owner or a manager/);
  await assert.rejects(asCashier('PUT', `/payments/${e1.id}/late-fee`, { action: 'set', amount: 0.5 }), /between ₹1/);
  await asCashier('PUT', `/payments/${e1.id}/late-fee`, { action: 'set', amount: 150 });
  assert.match(db.payments[e1.id].history.at(-1).note, /changed from ₹100 to ₹150/);
  await asCashier('PUT', `/payments/${e1.id}/late-fee`, { action: 'paid', mode: 'Cash', received_at: '2026-08-15' });
  assert.deepEqual([db.payments[e1.id].late_fee_status, db.payments[e1.id].late_fee_paid_at, db.payments[e1.id].late_fee_received_by, db.payments[e1.id].status], ['paid', '2026-08-15', 'Cashier', 'Remaining'], 'a late fee is separate from the installment');
  await assert.rejects(asCashier('PUT', `/payments/${e1.id}/late-fee`, { action: 'set', amount: 10 }), /already received/);
  await shopCall('PUT', `/payments/${e1.id}/late-fee`, { action: 'unpaid', reason: 'entered by mistake' });
  await shopCall('PUT', `/payments/${e1.id}/late-fee`, { action: 'waive', reason: 'regular customer' });
  assert.deepEqual([db.payments[e1.id].late_fee_status, db.payments[e1.id].late_fee_waived_by], ['waived', 'Owner']);
  await shopCall('PUT', `/payments/${e1.id}/late-fee`, { action: 'remove' });
  assert.deepEqual([db.payments[e1.id].late_fee, db.payments[e1.id].late_fee_status], [0, '']);
  console.log('Late fees: add, change, receive, undo, waive and remove, with roles and history; the installment itself is untouched.');

  // Payment link for an installment plus its late fee (no AutoPay on this plan).
  await shopCall('PUT', `/payments/${e2.id}/late-fee`, { action: 'set', amount: 50 });
  await assert.rejects(runAction({ ...ctx(cashier), razorpay: null }, 'paylink', { emi_id: lf.id, payment_id: e2.id }), /keys are not set up/);
  const made = await runAction(ctx(cashier), 'paylink', { emi_id: lf.id, payment_id: e2.id, include_late_fee: true, notify: true });
  const [, linkBody] = calls.filter((c) => c[0] === 'link').at(-1);
  assert.deepEqual([linkBody.amount, linkBody.customer.contact, linkBody.notify.sms, linkBody.notes.installment, linkBody.notes.late_fee, linkBody.notes.payment_id], [205000, '+919811122233', true, '1', '50', e2.id]);
  assert.ok(linkBody.reference_id.length <= 40);
  assert.deepEqual([made.pay_link.kind, made.pay_link.amount, db.payments[e2.id].pay_link.status, db.payments[e2.id].history.at(-1).action], ['link', 2050, 'created', 'link']);
  const reused = await runAction(ctx(cashier), 'paylink', { emi_id: lf.id, payment_id: e2.id, include_late_fee: true });
  assert.equal(reused.pay_link.id, made.pay_link.id, 'the same open link is shared again');
  const paidLink = (id, payId, paise, method = 'upi') => ({ event: 'payment_link.paid', payload: { payment_link: { entity: { ...links[id], status: 'paid', amount_paid: paise } }, payment: { entity: { id: payId, amount: paise, method, status: 'captured', created_at: unix('2026-09-07') } } } });
  const lp = await webhook(paidLink(made.pay_link.id, 'pay_link1', 205000));
  assert.deepEqual(lp.applied, ['installment', 'late fee']);
  const e2Now = db.payments[e2.id];
  assert.deepEqual([e2Now.status, e2Now.mode, e2Now.reference_id, e2Now.received_at, e2Now.received_by, e2Now.late_fee_status, e2Now.late_fee_reference, e2Now.pay_link.status], ['Done', 'UPI', 'pay_link1', '2026-09-07', 'Razorpay', 'paid', 'pay_link1', 'paid']);
  assert.deepEqual((await webhook(paidLink(made.pay_link.id, 'pay_link1', 205000))).skipped, 'pay_link1', 'a repeated link payment is ignored');

  // A link paid after the installment was already paid in cash is kept as a problem to refund.
  const l3 = await runAction(ctx(owner), 'paylink', { emi_id: lf.id, payment_id: e3.id });
  await shopCall('PUT', `/payments/${e3.id}`, { status: 'Done', mode: 'Cash', payment_date: e3.payment_date });
  const late = await webhook(paidLink(l3.pay_link.id, 'pay_link3', 200000, 'card'));
  assert.equal(late.applied.length, 0);
  assert.match(db.payments[e3.id].pay_link.problem, /already paid.*Refund/);
  assert.equal(db.payments[e3.id].reference_id, '', 'the cash payment is not overwritten');

  // Checking a link by hand records a payment the webhook missed; cancelling an open link.
  const lf2 = await shopCall('POST', '/emis', { customer_id: customer.id, product_name: 'Mixer', product_price: 2000, amount: 2000, emi_amount: 1000, total_emis: 2, emi_date: 5, emi_start_date: '2026-08-05' });
  const [f1, f2] = paymentsOf(lf2.id);
  const l4 = await runAction(ctx(cashier), 'paylink', { emi_id: lf2.id, payment_id: f1.id });
  links[l4.pay_link.id] = { ...links[l4.pay_link.id], status: 'paid', payments: [{ payment_id: 'pay_link4', amount: 100000, method: 'netbanking', created_at: unix('2026-08-06'), status: 'captured' }] };
  await runAction(ctx(cashier), 'paylink_check', { emi_id: lf2.id, payment_id: f1.id });
  assert.deepEqual([db.payments[f1.id].status, db.payments[f1.id].mode, db.payments[f1.id].reference_id], ['Done', 'Bank transfer', 'pay_link4']);
  const odd = await shopCall('POST', '/customers', { name: 'Ravi', mobile: '9999999999' });
  const lf3 = await shopCall('POST', '/emis', { customer_id: odd.id, product_name: 'Fan', product_price: 1000, amount: 1000, emi_amount: 1000, total_emis: 1, emi_date: 5, emi_start_date: '2026-08-05' });
  const oddLink = await runAction(ctx(cashier), 'paylink', { emi_id: lf3.id, payment_id: paymentsOf(lf3.id)[0].id, notify: true });
  assert.deepEqual([oddLink.contact_rejected, calls.filter((c) => c[0] === 'link').at(-1)[1].customer.contact, calls.filter((c) => c[0] === 'link').at(-1)[1].notify.sms], [true, undefined, false], 'a mobile number Razorpay refuses is left out');
  const l5 = await runAction(ctx(cashier), 'paylink', { emi_id: lf2.id, payment_id: f2.id });
  await runAction(ctx(cashier), 'paylink_cancel', { emi_id: lf2.id, payment_id: f2.id });
  assert.deepEqual([calls.at(-1)[0], db.payments[f2.id].pay_link.status], ['link-cancel', 'cancelled']);
  await assert.rejects(runAction(ctx(cashier), 'paylink', { emi_id: lf2.id, payment_id: f1.id }), /Nothing is due/);
  assert.ok(l5.pay_link.id);
  console.log('Payment links: installment + late fee, Razorpay SMS, reuse, webhook and manual check record it once; a late payment after cash is flagged.');
}

// AutoPay: late fee on the next charge, and the failed charge's own Razorpay link.
{
  const ap = await shopCall('POST', '/emis', { customer_id: customer.id, product_name: 'Washer', product_price: 9000, amount: 9000, emi_amount: 3000, total_emis: 3, emi_date: 5, emi_start_date: '2026-08-05' });
  const [w1, w2] = paymentsOf(ap.id);
  const apc = await runAction(ctx(owner), 'create', { emi_id: ap.id });
  const sub = subs[apc.subscription.subscription_id];
  await webhook({ event: 'subscription.activated', created_at: unix('2026-08-01'), payload: { subscription: { entity: { ...sub, status: 'active' } } } });
  await webhook(charged(sub, 'pay_w1', 3000, unix('2026-08-05')));
  await shopCall('PUT', `/payments/${w1.id}/late-fee`, { action: 'set', amount: 200 });
  await assert.rejects(runAction(ctx(cashier), 'latefee_autopay', { emi_id: ap.id, payment_id: w1.id }), /owner or a manager/);
  await runAction(ctx(owner), 'latefee_autopay', { emi_id: ap.id, payment_id: w1.id });
  assert.deepEqual(calls.filter((c) => c[0] === 'addon').at(-1).slice(1), [sub.id, 'Late fee EMI 1', 200]);
  assert.ok(db.payments[w1.id].late_fee_autopay.addon_id);
  await assert.rejects(shopCall('PUT', `/payments/${w1.id}/late-fee`, { action: 'waive' }), /Take it off AutoPay first/);
  await assert.rejects(runAction(ctx(owner), 'paylink', { emi_id: ap.id, payment_id: w1.id, include_late_fee: true }), /Nothing is due/, 'a fee on AutoPay is not put on a link too');
  const withFee = await webhook(charged(sub, 'pay_w2', 3200, unix('2026-09-05')));
  assert.deepEqual(withFee.problems, []);
  assert.deepEqual([db.payments[w2.id].status, db.payments[w1.id].late_fee_status, db.payments[w1.id].late_fee_reference, db.payments[w1.id].late_fee_mode], ['Done', 'paid', 'pay_w2', 'Mandate']);
  await assert.rejects(shopCall('PUT', `/payments/${w1.id}/late-fee`, { action: 'unpaid' }), /Refund it in Razorpay/);

  // Taking a fee off AutoPay before it is charged.
  const w3 = paymentsOf(ap.id)[2];
  await shopCall('PUT', `/payments/${w3.id}/late-fee`, { action: 'set', amount: 75 });
  await runAction(ctx(owner), 'latefee_autopay', { emi_id: ap.id, payment_id: w3.id });
  await runAction(ctx(owner), 'latefee_autopay_remove', { emi_id: ap.id, payment_id: w3.id });
  assert.equal(db.payments[w3.id].late_fee_autopay, null);
  await shopCall('PUT', `/payments/${w3.id}/late-fee`, { action: 'waive' });

  // A failed charge: the link shared is Razorpay's own invoice link for that charge.
  await webhook({ event: 'subscription.pending', created_at: unix('2026-10-05'), payload: { subscription: { entity: { ...sub, status: 'pending' } } } });
  invoices[sub.id] = [
    { id: 'inv_w1', status: 'paid', amount: 300000, amount_paid: 300000, payment_id: 'pay_w1', paid_at: unix('2026-08-05'), billing_start: 1 },
    { id: 'inv_w3', status: 'issued', amount: 300000, amount_due: 300000, short_url: 'https://rzp.io/i/inv_w3', billing_start: 3 },
  ];
  const before = calls.filter((c) => c[0] === 'link').length;
  const inv = await runAction(ctx(cashier), 'paylink', { emi_id: ap.id, payment_id: w3.id });
  assert.deepEqual([inv.pay_link.kind, inv.pay_link.url, inv.pay_link.amount, calls.filter((c) => c[0] === 'link').length], ['invoice', 'https://rzp.io/i/inv_w3', 3000, before], 'no new payment link is made for a failed AutoPay charge');
  const paidInv = await webhook({ event: 'invoice.paid', payload: { invoice: { entity: { id: 'inv_w3', subscription_id: sub.id, status: 'paid', amount: 300000, amount_paid: 300000, payment_id: 'pay_w3', paid_at: unix('2026-10-07') } }, payment: { entity: { id: 'pay_w3', method: 'upi', amount: 300000 } } } });
  assert.deepEqual(paidInv.applied.map((a) => a.payment_number), [3]);
  assert.deepEqual([db.payments[w3.id].status, db.payments[w3.id].reference_id, db.payments[w3.id].pay_link.status], ['Done', 'pay_w3', 'paid']);
  assert.equal((await webhook(charged(sub, 'pay_w3', 3000, unix('2026-10-07')))).skipped[0], 'pay_w3', 'the same charge reported as subscription.charged is not counted again');
  assert.equal(db.emis[ap.id].subscription_status, 'Completed');
  console.log('AutoPay late fee rides on the next charge (or is taken off); a failed charge shares its own Razorpay invoice link, recorded once.');
}

const body = JSON.stringify({ event: 'subscription.charged' });
const signature = createHmac('sha256', 'whsec').update(body).digest('hex');
assert.equal(verifySignature(Buffer.from(body), signature, 'whsec'), true);
assert.equal(verifySignature(Buffer.from(body + ' '), signature, 'whsec'), false);
assert.equal(verifySignature(Buffer.from(body), 'abc', 'whsec'), false);
assert.equal(verifySignature(Buffer.from(body), signature, ''), false);
// Razorpay first, bill last: check the bill, create AutoPay for the plan id it will use, save, attach.
{
  const reserved = '11111111-2222-4333-8444-555555555555';
  const draft = { customer_id: customer.id, sale_type: 'installment', initial_payment: 18, installment_count: 3, installment_start_date: '2027-03-10', installment_collection_method: 'Razorpay AutoPay', installment_plan_id: reserved, lines: [{ description: 'Cooler', quantity: 1, rate: 118, gst_rate: 18 }] };
  const before = Object.keys(db.invoices || {}).length;
  const checked = await shopCall('POST', '/invoices/check', draft);
  assert.equal(checked.plan.id, reserved, 'the check uses the reserved plan id');
  assert.deepEqual(checked.payments.map((p) => p.amount), [34, 33, 33]);
  assert.equal(Object.keys(db.invoices || {}).length, before, 'checking saves nothing');
  assert.equal(db.emis[reserved], undefined);
  await assert.rejects(runAction(ctx(cashier), 'prepare', { emi_id: reserved, draft: {} }), /owner or a manager/);
  const prepared = await runAction(ctx(owner), 'prepare', { emi_id: reserved, notify: false, draft: { customer_id: customer.id, customer_name: 'Meena', product_name: 'Cooler', payments: checked.payments } });
  const subId = prepared.subscription.subscription_id;
  assert.equal(subs[subId].notes.emi_id, reserved, 'the subscription is tied to the reserved plan id');
  assert.equal(prepared.coverage.amount, 33);
  assert.equal(prepared.coverage.addon, 1, 'the extra rupee rides on the first charge');
  // A subscription made for another plan cannot be attached here, and an unsaved bill cannot be attached.
  await assert.rejects(runAction(ctx(owner), 'attach', { emi_id: plan.id, subscription_id: subId }), /not made for this bill/);
  await assert.rejects(runAction(ctx(owner), 'attach', { emi_id: reserved, subscription_id: subId }));
  const saved = await shopCall('POST', '/invoices', draft);
  assert.equal(saved.installment_plan_id, reserved, 'the saved bill uses the reserved plan id');
  await assert.rejects(runAction(ctx(owner), 'prepare', { emi_id: reserved, draft: { payments: checked.payments } }), /already saved/);
  await assert.rejects(runAction(ctx(owner), 'discard', { emi_id: reserved, subscription_id: subId }), /saved/);
  const attached = await runAction(ctx(owner), 'attach', { emi_id: reserved, subscription_id: subId });
  assert.equal(attached.subscription.subscription_id, subId);
  assert.equal(db.emis[reserved].razorpay.subscription_id, subId);
  assert.equal(db.emis[reserved].razorpay.first_installment, 1);
  assert.equal((await runAction(ctx(owner), 'attach', { emi_id: reserved, subscription_id: subId })).subscription.subscription_id, subId, 'attaching again is harmless');
  // A reserved id that is already taken is not reused.
  const again = await shopCall('POST', '/invoices', { ...draft, lines: [{ description: 'Fan', quantity: 1, rate: 118, gst_rate: 18 }] });
  assert.notEqual(again.installment_plan_id, reserved);
  // Going back before saving cancels the AutoPay in Razorpay.
  const other = '99999999-2222-4333-8444-555555555555';
  const p2 = await runAction(ctx(owner), 'prepare', { emi_id: other, draft: { customer_id: customer.id, customer_name: 'Meena', product_name: 'Heater', payments: checked.payments } });
  await runAction(ctx(owner), 'discard', { emi_id: other, subscription_id: p2.subscription.subscription_id });
  assert.deepEqual(calls.at(-1), ['cancel', p2.subscription.subscription_id, false]);
  console.log('Razorpay first: bill checked without saving, AutoPay created for its plan id, bill saved, AutoPay attached; going back cancels it.');
}

const unknown = await webhook(charged({ id: 'sub_UNKNOWN', plan_id: 'x' }, 'pay_z', 100, unix('2027-01-01')));
assert.match(unknown.ignored, /no plan/);
assert.ok(audits.every((a) => a.staff), 'every change is audited with who made it');
console.log('Signatures are checked; events for unlinked subscriptions are ignored.');
console.log('Razorpay AutoPay checks passed.');
