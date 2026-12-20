// Serial units (received by purchases, picked by invoices, released by edits,
// deletes and returns) and weekly supplier payments spread over open challans.
// Runs on the local backend and on the Firebase browser engine.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.EMI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'shopsuite-serials-'));
const { default: app } = await import('../backend/dist/app.js');
const { BACKUP_COLLECTIONS } = await import('../backend/dist/db/cloudBackup.js');
const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
async function http(route, body, method = body === undefined ? 'GET' : 'POST', status = method === 'POST' ? 201 : 200) {
  const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json();
  assert.equal(response.status, status, `${method} ${route}: ${JSON.stringify(data)}`);
  return data;
}

async function suite(request, tag) {
  const tv = await request('/products', { name: `Samsung 43 LED TV ${tag}`, price: 30000, cost_price: 0, stock: 0, model_number: 'UA43' });
  const units = (status = '') => request(`/products/serials?product_id=${tv.id}${status ? '&status=' + status : ''}`);
  const stock = async () => (await request('/products')).find((p) => p.id === tv.id).stock;

  // Purchase with serials (lower-case and spaces are normalised).
  const bill = await request('/shop/purchases', { supplier: `Weekly Supplier ${tag}`, reference: 'B-1', date, document_type: 'bill', scanned: true, lines: [{ product_id: tv.id, quantity: 3, cost_price: 24500, gst_rate: 18, serials: ['r4aw 801', 'R4AW802'] }] });
  assert.equal(bill.document_type, 'bill');
  assert.equal(bill.scanned, true);
  assert.deepEqual(bill.lines[0].serials, ['R4AW801', 'R4AW802']);
  assert.equal(await stock(), 3);
  assert.deepEqual((await units('in_stock')).map((u) => u.serial), ['R4AW801', 'R4AW802']);
  assert.equal((await units())[0].cost_price, 24500);

  // Refused: serial already in stock, more serials than quantity, same serial twice.
  await request('/shop/purchases', { supplier: 'X', date, lines: [{ product_id: tv.id, quantity: 1, cost_price: 1, serials: ['R4AW801'] }] }, 'POST', 400);
  await request('/shop/purchases', { supplier: 'X', date, lines: [{ product_id: tv.id, quantity: 1, cost_price: 1, serials: ['N1', 'N2'] }] }, 'POST', 400);
  await request('/shop/purchases', { supplier: 'X', date, lines: [{ product_id: tv.id, quantity: 1, cost_price: 1, serials: ['N3'] }, { product_id: tv.id, quantity: 1, cost_price: 1, serials: ['N3'] }] }, 'POST', 400);
  assert.equal(await stock(), 3, 'refused purchases must not change stock');

  // Sell one TV with serial 801.
  const line = { product_id: tv.id, description: tv.name, quantity: 1, rate: 30000, gst_rate: 0, discount: 0 };
  const sale = await request('/invoices', { issue_date: date, customer_name: 'Ramesh', initial_payment: 30000, payment_mode: 'Cash', lines: [{ ...line, serials: ['R4AW801'], serial_number: 'R4AW801' }] });
  let sold = (await units()).find((u) => u.serial === 'R4AW801');
  assert.equal(sold.status, 'sold');
  assert.equal(sold.invoice_id, sale.id);
  assert.equal(sold.invoice_number, sale.number);
  assert.equal(await stock(), 2);

  // Refused: selling a sold serial, an unknown serial, two serials for quantity 1, same serial on two lines.
  await request('/invoices', { issue_date: date, initial_payment: 30000, payment_mode: 'Cash', lines: [{ ...line, serials: ['R4AW801'] }] }, 'POST', 400);
  await request('/invoices', { issue_date: date, initial_payment: 30000, payment_mode: 'Cash', lines: [{ ...line, serials: ['NOPE'] }] }, 'POST', 400);
  await request('/invoices', { issue_date: date, initial_payment: 30000, payment_mode: 'Cash', lines: [{ ...line, serials: ['R4AW802', 'R4AW801'] }] }, 'POST', 400);
  await request('/invoices', { issue_date: date, initial_payment: 60000, payment_mode: 'Cash', lines: [{ ...line, serials: ['R4AW802'] }, { ...line, serials: ['R4AW802'] }] }, 'POST', 400);
  assert.equal(await stock(), 2, 'refused sales must not change stock');

  // Edit the sale to the other unit: 801 back in stock, 802 sold.
  await request(`/invoices/${sale.id}`, { lines: [{ ...line, serials: ['R4AW802'] }] }, 'PUT', 200);
  let all = await units();
  assert.equal(all.find((u) => u.serial === 'R4AW801').status, 'in_stock');
  assert.equal(all.find((u) => u.serial === 'R4AW802').status, 'sold');

  // Partial return of the whole line puts 802 back.
  await request(`/business/invoices/${sale.id}/partial-return`, { date, mode: 'Cash', reason: 'Not working', lines: [{ index: 0, quantity: 1 }] });
  all = await units();
  assert.equal(all.find((u) => u.serial === 'R4AW802').status, 'in_stock');
  assert.equal(all.find((u) => u.serial === 'R4AW802').invoice_id, '');

  // Delete releases too.
  const second = await request('/invoices', { issue_date: date, initial_payment: 30000, payment_mode: 'Cash', lines: [{ ...line, serials: ['R4AW801'] }] });
  assert.equal((await units('sold')).length, 1);
  await request(`/invoices/${second.id}`, undefined, 'DELETE', 200);
  assert.equal((await units('in_stock')).length, 2);

  // Lines without serials keep working exactly as before.
  await request('/invoices', { issue_date: date, initial_payment: 30000, payment_mode: 'Cash', lines: [line] });

  // Weekly payment over two unpaid challans, oldest first.
  const supplier = `Challan Supplier ${tag}`;
  const c1 = await request('/shop/purchases', { supplier, reference: 'Challan 11', date: '2026-11-01', document_type: 'challan', lines: [{ product_id: tv.id, quantity: 1, cost_price: 1000, gst_rate: 0 }] });
  const c2 = await request('/shop/purchases', { supplier, reference: 'Challan 12', date: '2026-11-08', document_type: 'challan', lines: [{ product_id: tv.id, quantity: 1, cost_price: 500, gst_rate: 0 }] });
  assert.equal(c1.document_type, 'challan');
  await request('/business/supplier-payments/allocate', { supplier, amount: 1501, mode: 'Cash', date }, 'POST', 400);
  await request('/business/supplier-payments/allocate', { supplier: 'Nobody', amount: 10, mode: 'Cash', date }, 'POST', 400);
  await request('/business/supplier-payments/allocate', { supplier, amount: 10, mode: 'Barter', date }, 'POST', 400);
  const paid = await request('/business/supplier-payments/allocate', { supplier: supplier.toUpperCase(), amount: 1200, mode: 'UPI', date, reference: 'Weekly' });
  assert.equal(paid.owed_before, 1500);
  assert.equal(paid.owed_after, 300);
  assert.deepEqual(paid.receipts.map((r) => [r.purchase_id, r.amount]), [[c1.id, 1000], [c2.id, 200]]);
  const account = (await request('/business/suppliers')).find((s) => s.name === supplier);
  assert.equal(account.balance, 300);

  // GST-included prices add up to exactly the entered price (used to drift by a paisa per line).
  const bulb = await request('/products', { name: `Bulb ${tag}`, price: 124, gst_rate: 5, stock: 50 });
  const priced = [[124, 5, 1], [272, 5, 2], [901, 5, 1], [1049, 5, 2], [30000, 18, 3], [24999, 28, 1]];
  const exact = await request('/invoices', { issue_date: date, initial_payment: priced.reduce((n, [r, , q]) => n + r * q, 0), payment_mode: 'Cash', lines: priced.map(([rate, gst_rate, quantity]) => ({ product_id: bulb.id, description: 'Bulb', quantity, rate, gst_rate, discount: 0, price_includes_gst: true })) });
  assert.equal(exact.total, 124 + 544 + 901 + 2098 + 90000 + 24999);
  for (const l of exact.lines) assert.equal(Math.round((l.taxable_amount + l.tax_amount) * 100), Math.round(l.quantity * l.rate * 100));
  assert.equal(exact.remaining_amount, 0);
  const purchaseExact = await request('/shop/purchases', { supplier: 'GST check', date, lines: [{ product_id: bulb.id, quantity: 2, cost_price: 272, gst_rate: 5, price_includes_gst: true }] });
  assert.equal(purchaseExact.total, 544);
}

try {
  await suite(http, 'local');
  assert.ok(BACKUP_COLLECTIONS.includes('serial_units'), 'serial_units must be backed up');
  assert.ok(readFileSync('frontend/src/firebase/client.ts', 'utf8').includes("'serial_units'"), 'Firebase client must know serial_units');
  const rules = readFileSync('firestore.rules', 'utf8');
  assert.equal((rules.match(/'serial_units'/g) || []).length >= 3, true, 'rules must let cashiers read/write serial units and validate them');
  console.log('PASS: local serial units and weekly supplier payments.');
  const { dispatch } = await import('../frontend/src/firebase/business-engine.js');
  const stage = { store: {}, sequences: {}, async load() {}, async loadDoc() {}, async query(name, field, value) { return Object.values(this.store[name] || {}).filter((r) => r[field] === value); } };
  const firebaseRequest = async (route, body, method = body === undefined ? 'GET' : 'POST', status = method === 'POST' ? 201 : 200) => {
    const reply = await dispatch(method, route, body, stage, { role: 'owner' });
    assert.equal(reply.status, status, `${method} ${route}: ${JSON.stringify(reply.data)}`);
    return reply.data;
  };
  await suite(firebaseRequest, 'firebase');
  console.log('PASS: Firebase browser engine serial units and weekly supplier payments.');
} finally {
  server.close();
}
