import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.EMI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'shopsuite-visits-'));
const { default: app } = await import('../backend/dist/app.js');
const { updateDoc, getDocById } = await import('../backend/dist/db/localdb.js');
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}/api`;
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const later = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
async function request(route, body, method = body === undefined ? 'GET' : 'POST', status = body === undefined ? 200 : method === 'POST' ? 201 : 200) {
  const r = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await r.json();
  assert.equal(r.status, status, `${method} ${route}: ${JSON.stringify(data)}`);
  return data;
}
try {
  const customer = await request('/customers', { name: 'Visit Test', mobile: '9876543210', address: 'Ward 4, near temple' });
  const plan = await request('/emis', { customer_id: customer.id, product_name: 'TV', product_price: 9000, amount: 9000, emi_amount: 3000, total_emis: 3, emi_date: 5, emi_start_date: '2026-01-05' });

  // Planning checks the customer, date and purpose.
  await request('/visits', { customer_id: 'nope', purpose: 'EMI collection', planned_date: today }, 'POST', 400);
  await request('/visits', { customer_id: customer.id, purpose: 'Picnic', planned_date: today }, 'POST', 400);
  await request('/visits', { customer_id: customer.id, purpose: 'EMI collection', planned_date: '2026-13-40' }, 'POST', 400);
  const visit = await request('/visits', { customer_id: customer.id, emi_id: plan.id, purpose: 'EMI collection', planned_date: today, assigned_to: 'Ravi' });
  assert.equal(visit.status, 'Planned');
  assert.equal(visit.address, 'Ward 4, near temple');
  assert.equal(visit.mobile, '9876543210');

  // Outcomes need their details.
  await request(`/visits/${visit.id}`, { action: 'done', outcome: 'Collected' }, 'PUT', 400);
  await request(`/visits/${visit.id}`, { action: 'done', outcome: 'Promised to pay' }, 'PUT', 400);
  await request(`/visits/${visit.id}`, { action: 'done', outcome: 'Promised to pay', promise_date: '2020-01-01' }, 'PUT', 400);
  const done = await request(`/visits/${visit.id}`, { action: 'done', outcome: 'Partly collected', amount_collected: 1500, mode: 'UPI', promise_date: later(3), promise_amount: 1500, next_visit_date: later(3) }, 'PUT');
  assert.equal(done.status, 'Done');
  assert.equal(done.amount_collected, 1500);
  assert.equal(done.promise_date, later(3));
  assert.ok(done.follow_up, 'a next-visit date plans a follow-up visit');
  await request(`/visits/${visit.id}`, { action: 'done', outcome: 'Collected', amount_collected: 1 }, 'PUT', 409);

  let all = await request('/visits');
  assert.equal(all.length, 2);
  const follow = all.find((v) => v.id === done.follow_up.id);
  assert.equal(follow.status, 'Planned');
  assert.equal(follow.emi_id, plan.id);

  // Edit, cancel and reopen.
  await request(`/visits/${follow.id}`, { action: 'edit', planned_date: later(5) }, 'PUT');
  await request(`/visits/${follow.id}`, { action: 'cancel', reason: 'Customer called, will come to shop' }, 'PUT');
  await request(`/visits/${follow.id}`, { action: 'edit', notes: 'x' }, 'PUT', 409);
  const reopened = await request(`/visits/${follow.id}`, { action: 'reopen' }, 'PUT');
  assert.equal(reopened.status, 'Planned');
  assert.deepEqual(reopened.history.map((h) => h.action), ['planned', 'edited', 'cancelled', 'reopened']);
  await request(`/visits/${follow.id}`, { action: 'fly' }, 'PUT', 400);

  // The cashbook counts late fees received on their day and mode.
  const payments = (await request('/payments')).filter((p) => p.emi_id === plan.id).sort((a, b) => a.payment_number - b.payment_number);
  await request(`/payments/${payments[0].id}/late-fee`, { action: 'set', amount: 200, note: 'Late by 10 days' }, 'PUT');
  await request(`/payments/${payments[0].id}/late-fee`, { action: 'paid', mode: 'Cash', received_at: today }, 'PUT');
  assert.equal((await getDocById('payments', payments[0].id)).late_fee_status, 'paid');
  const cash = (await request(`/business/reconciliation?date=${today}`)).summary.find((r) => r.mode === 'Cash');
  assert.equal(cash.incoming, 200);

  // Reminders include a due late fee and skip installments Razorpay is charging.
  await request(`/payments/${payments[1].id}/late-fee`, { action: 'set', amount: 100 }, 'PUT');
  let queue = await request('/business/reminder-queue');
  assert.equal(queue.find((r) => r.target_id === payments[1].id).amount, 3100);
  await updateDoc('emis', plan.id, { razorpay: { subscription_id: 'sub_X', status: 'active' } });
  queue = await request('/business/reminder-queue');
  assert.ok(!queue.some((r) => r.target_id === payments[1].id), 'AutoPay-charged installments are not in the reminder queue');
  await updateDoc('emis', plan.id, { razorpay: { subscription_id: 'sub_X', status: 'halted' } });
  queue = await request('/business/reminder-queue');
  assert.equal(queue.find((r) => r.target_id === payments[1].id).autopay_status, 'halted');
  console.log('PASS: customer visits (plan, outcome, follow-up, edit, cancel, reopen), cashbook late fees, reminder queue AutoPay and late fees.');
} finally {
  server.close();
}
