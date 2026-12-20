// Installment history: who received, undid or corrected a payment, a chosen
// received date, and plan creation/edit entries. Uses a temporary data folder.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.EMI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'shopsuite-installment-history-'));
process.env.HUB_MODE = '1';
const { default: app } = await import('../backend/dist/app.js');
const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
async function request(route, body, method = 'POST', status = 201) {
  const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', 'X-Request-ID': crypto.randomUUID() }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json();
  assert.equal(response.status, status, JSON.stringify(data));
  return data;
}
const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
try {
  const customer = await request('/customers', { name: 'Meena', mobile: '9811122233' });
  const plan = await request('/emis', { customer_id: customer.id, product_name: 'Fridge', product_price: 12000, file_charge: 500, down_payment: 2500, amount: 10000, emi_amount: 2500, total_emis: 4, emi_date: 5, emi_start_date: '2026-01-05', notes: 'Guarantor: brother' });
  assert.equal(plan.notes, 'Guarantor: brother');
  assert.equal(plan.history.length, 1);
  assert.equal(plan.history[0].action, 'created');
  assert.ok(plan.created_by);
  const [first, second] = (await request(`/payments/emi/${plan.id}`, undefined, 'GET', 200)).sort((a, b) => a.payment_number - b.payment_number);
  console.log('A new plan records who created it and keeps its notes.');

  // Paying records who received it and when; a chosen past date is kept.
  await request(`/payments/${first.id}`, { status: 'Done', mode: 'UPI', received_at: '2099-01-01' }, 'PUT', 400);
  const paid = await request(`/payments/${first.id}`, { status: 'Done', mode: 'UPI', received_at: '2026-01-06', reference_id: 'UPI123', notes: 'Paid by son' }, 'PUT', 200);
  assert.equal(paid.received_at, '2026-01-06');
  assert.ok(paid.received_by);
  assert.ok(paid.recorded_at);
  assert.equal(paid.history.length, 1);
  assert.deepEqual([paid.history[0].action, paid.history[0].mode, paid.history[0].reference, paid.history[0].note], ['paid', 'UPI', 'UPI123', 'Paid by son']);
  assert.equal(paid.receipt.received, '2026-01-06');
  const quick = await request(`/payments/${second.id}`, { status: 'Done', mode: 'Cash' }, 'PUT', 200);
  assert.equal(quick.received_at, todayIST, 'a quick payment is dated today');
  console.log('Payments record the staff member, received date, reference and note; future dates are refused.');

  // Correcting a paid installment keeps the earlier values in its history.
  const corrected = await request(`/payments/${first.id}`, { status: 'Done', mode: 'Cash', received_at: '2026-01-07', reference_id: 'UPI123', notes: 'Paid by son' }, 'PUT', 200);
  assert.equal(corrected.history.length, 2);
  assert.equal(corrected.history[1].action, 'edited');
  assert.deepEqual(corrected.history[1].before, { received_at: '2026-01-06', mode: 'UPI', reference: 'UPI123' });
  assert.equal(corrected.receipt.received, '2026-01-07');
  assert.equal(corrected.receipt.mode, 'Cash');
  const same = await request(`/payments/${first.id}`, { status: 'Done', mode: 'Cash', received_at: '2026-01-07', reference_id: 'UPI123', notes: 'Paid by son' }, 'PUT', 200);
  assert.equal(same.history.length, 2, 'saving unchanged details adds no entry');

  // Undoing keeps the trail, with its reason, and clears who received it.
  const undone = await request(`/payments/${first.id}`, { status: 'Remaining', mode: '', reason: 'Marked by mistake' }, 'PUT', 200);
  assert.equal(undone.received_at, null);
  assert.equal(undone.received_by, '');
  assert.equal(undone.history.length, 3);
  assert.deepEqual([undone.history[2].action, undone.history[2].note, undone.history[2].received_at], ['undone', 'Marked by mistake', '2026-01-07']);
  const stored = (await request(`/payments/emi/${plan.id}`, undefined, 'GET', 200)).find((p) => p.id === first.id);
  assert.equal(stored.history.length, 3);
  console.log('Corrections and undos are kept in the payment history with earlier values and the reason.');

  // Plan edits list each changed field; a status-only change is labelled as such.
  const edited = await request(`/emis/${plan.id}`, { product_name: 'Fridge 260L', notes: 'Guarantor: brother (9800000000)', change_reason: 'Model corrected' }, 'PUT', 200);
  const entry = edited.history.at(-1);
  assert.equal(entry.action, 'edited');
  assert.deepEqual(entry.changes.map((c) => c.field).sort(), ['Notes', 'Product']);
  assert.equal(entry.note, 'Model corrected');
  const status = await request(`/emis/${plan.id}`, { subscription_status: 'Defaulted' }, 'PUT', 200);
  assert.equal(status.history.at(-1).action, 'status');
  assert.equal(status.history.length, 3);
  const unchanged = await request(`/emis/${plan.id}`, { subscription_status: 'Defaulted' }, 'PUT', 200);
  assert.equal(unchanged.history.length, 3, 'an unchanged save adds no entry');
  console.log('Plan edits record each changed field, who made them and why.');
  console.log('Installment history checks passed.');
} finally {
  server.close();
}
