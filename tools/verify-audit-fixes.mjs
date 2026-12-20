// Regression checks for the November 2026 audit fixes: customer mobile rules,
// audit trail, seed route lock, records export, UPI QR on bills, Firebase
// write-query narrowing, and the GST / profit / schedule calculations.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
process.env.EMI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'shopsuite-audit-fixes-'));
process.env.HUB_MODE = '1';
const { default: app } = await import('../backend/dist/app.js');
const { canonicalMobile } = await import('../backend/dist/routes/customers.js');
const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
async function request(route, body, method = 'POST', status = 201, raw = false) {
  const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', 'X-Request-ID': crypto.randomUUID() }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = raw ? await response.text() : await response.json();
  assert.equal(response.status, status, raw ? data.slice(0, 300) : JSON.stringify(data)); return data;
}
try {
  // Mobile numbers are stored in one form and duplicates are caught in any spelling.
  for (const [input, expected] of [['98765 43210', '9876543210'], ['+91 98765-43210', '9876543210'], ['098765 43210', '9876543210'], ['919876543210', '9876543210'], ['+44 20 7946 0958', '+442079460958'], ['', '']]) assert.equal(canonicalMobile(input), expected, input);
  const first = await request('/customers', { name: '  Ramesh  ', mobile: '98765 43210' });
  assert.equal(first.mobile, '9876543210'); assert.equal(first.name, 'Ramesh');
  const dup = await request('/customers', { name: 'Other', mobile: '+91 98765-43210' }, 'POST', 400);
  assert.match(dup.error, /already exists for Ramesh/);
  const second = await request('/customers', { name: 'Suresh', mobile: '9123456780' });
  await request(`/customers/${second.id}`, { name: 'Suresh', mobile: '98765-43210' }, 'PUT', 400);
  await request(`/customers/${second.id}`, { name: '   ', mobile: '9123456780' }, 'PUT', 400);
  const kept = await request(`/customers/${second.id}`, { name: 'Suresh Patel' }, 'PUT', 200);
  assert.equal(kept.mobile, '9123456780'); assert.equal(kept.name, 'Suresh Patel');
  console.log('Customer names and mobile numbers are standardised and duplicates are rejected on create and edit.');

  // Every committed write is recorded with the records it changed, outside the shop file.
  const audit = await request('/audit', undefined, 'GET', 200);
  const created = audit.find((entry) => entry.action === 'POST /api/customers' && entry.paths?.includes(`customers/${first.id}`));
  assert.ok(created, JSON.stringify(audit.slice(0, 3)));
  assert.equal(created.details.find((d) => d.path === `customers/${first.id}`).op, 'create');
  const edit = audit.find((entry) => entry.action === `PUT /api/customers/${second.id}`);
  assert.ok(edit.details[0].fields.includes('name'));
  assert.equal(audit.filter((entry) => entry.paths?.includes(`customers/${second.id}`) && entry.action.startsWith('PUT')).length, 1, 'rejected edits are not audited');
  const dataFile = JSON.parse(readFileSync(path.join(process.env.EMI_DATA_DIR, 'emi-data.json'), 'utf8'));
  assert.equal(dataFile.audit_log, undefined, 'audit trail no longer grows inside the shop file');
  console.log('Audit trail records staff action, changed records and fields in audit-log.jsonl.');

  // Sample data cannot be injected into a real shop; the full export omits replay records.
  await request('/seed/add-all-data', {}, 'POST', 404);
  const exported = await request('/sync/export', undefined, 'GET', 200);
  assert.ok(exported.customers[first.id]); assert.equal(exported._requests, undefined);
  console.log('Seed route is disabled and the records export is complete.');

  // UPI QR carries the balance due; invalid IDs and GSTINs are rejected.
  await request('/shop/settings', { name: 'ShopSuite', upi_id: 'not a upi id' }, 'PUT', 400);
  await request('/shop/settings', { name: 'ShopSuite', gstin: '24ABC' }, 'PUT', 400);
  await request('/shop/settings', { name: 'ShopSuite', upi_id: 'shopsuite@okaxis', gstin: '24aaaaa0000a1z8' }, 'PUT', 200);
  assert.equal((await request('/shop/settings', undefined, 'GET', 200)).gstin, '24AAAAA0000A1Z8');
  const product = await request('/products', { name: 'Ceiling fan', price: 1180, stock: 4, gst_rate: 18, hsn_code: '8414', cost_price: 800 });
  const bill = await request('/invoices', { customer_id: first.id, sale_type: 'credit', lines: [{ product_id: product.id, description: 'Ceiling fan', quantity: 1, rate: 1180, gst_rate: 18 }] });
  const html = await request(`/invoices/${bill.id}/print?language=en`, undefined, 'GET', 200, true);
  assert.ok(html.includes('alt="UPI payment QR code"') && html.includes('data:image/png;base64,'), 'UPI QR printed');
  assert.ok(html.includes('Scan to pay &#8377;1180.00'));
  const { upiLink } = await import('../backend/dist/routes/documents.js');
  assert.equal(upiLink('shopsuite@okaxis', 'ShopSuite', 1180, bill.number), `upi://pay?pa=shopsuite@okaxis&pn=ShopSuite%20Vision&am=1180.00&cu=INR&tn=Bill%20${bill.number}`);
  console.log('Invoices print a UPI QR for the exact balance due.');

  // Khata payments read only the customer's own records and still allocate correctly.
  const accounts = await request('/shop/credit-accounts', undefined, 'GET', 200);
  assert.equal(accounts.find((a) => a.id === first.id).balance, 1180);
} finally { server.close(); }

// Firebase engine: an equality search inside a write reads matching records, not the collection.
const { dispatch } = await import('../frontend/src/firebase/business-engine.js');
const store = { customers: {} }, calls = [];
const stage = {
  store, sequences: {},
  load: async (name) => { calls.push('load:' + name); },
  loadWhere: async (name, field, value) => { calls.push(`where:${name}.${field}=${value}`); },
  loadDoc: async () => {}, query: async () => [],
};
const reply = await dispatch('POST', '/customers', { name: 'Engine customer', mobile: '99887 76655' }, stage, { role: 'owner' });
assert.equal(reply.status, 201, JSON.stringify(reply));
assert.ok(calls.includes('where:customers.mobile=9988776655'), calls.join());
assert.ok(!calls.includes('load:customers'), 'customer duplicate check must not read every customer');
console.log('Firebase writes query only matching records for duplicate checks.');

// Settings with a payment QR image save in the browser engine, where Buffer does not exist.
const png = 'data:image/png;base64,' + 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const savedBuffer = globalThis.Buffer;
try {
  delete globalThis.Buffer;
  const settingsStage = { store: {}, sequences: {}, load: async () => {}, loadDoc: async () => {}, query: async () => [] };
  const ok = await dispatch('PUT', '/shop/settings', { name: 'ShopSuite', payment_qr: png }, settingsStage, { role: 'owner' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const fake = await dispatch('PUT', '/shop/settings', { name: 'ShopSuite', payment_qr: 'data:image/png;base64,' + btoa('not an image at all') }, settingsStage, { role: 'owner' });
  assert.equal(fake.status, 400);
} finally { globalThis.Buffer = savedBuffer; }
console.log('Shop settings with a payment QR image save without Node Buffer (Firebase mode).');

// Pure calculations: GST working files, profit, warranty dates and the reminder schedule.
const bundle = async (entry) => import('data:text/javascript;base64,' + Buffer.from((await build({ entryPoints: [entry], write: false, bundle: true, format: 'esm', platform: 'neutral' })).outputFiles[0].text).toString('base64'));
const { gstReport, gstCsvFiles, profitReport } = await bundle('frontend/src/services/gstReports.ts');
const invoices = [
  { number: 'INV-1', issue_date: '2026-11-02', total: 1180, gst_type: 'cgst_sgst', customer_gstin: '', lines: [{ description: 'Fan', hsn_code: '8414', unit: 'Nos', quantity: 1, gst_rate: 18, taxable_amount: 1000, tax_amount: 180, line_total: 1180, cost_price: 800, product_id: 'p1' }] },
  { number: 'INV-2', issue_date: '2026-11-03', total: 2360, gst_type: 'igst', customer_gstin: '27AAPFU0939F1ZV', customer_name: 'Pune Traders', lines: [{ description: 'Fan', hsn_code: '8414', unit: 'Nos', quantity: 2, gst_rate: 18, taxable_amount: 2000, tax_amount: 360, line_total: 2360, cost_price: 800, product_id: 'p1' }] },
];
const gst = gstReport(invoices, [], '24AAAAA0000A1Z8');
assert.deepEqual([gst.summary.taxable, gst.summary.cgst, gst.summary.sgst, gst.summary.igst], [3000, 90, 90, 360]);
assert.equal(gst.b2b.length, 1); assert.equal(gst.b2b[0].pos, '27-Maharashtra'); assert.equal(gst.b2b[0].date, '03-Nov-2026');
assert.equal(gst.b2cs[0].pos, '24-Gujarat'); assert.equal(gst.hsn[0].quantity, 3);
assert.ok(gstCsvFiles(gst)['gstr1-b2b.csv'].includes('27AAPFU0939F1ZV,Pune Traders,INV-2,03-Nov-2026,2360,27-Maharashtra,N,Regular B2B,18,2000,360,0,0,0'));
const profit = profitReport(invoices, [{ id: 'p1', category: 'Fans' }]);
assert.deepEqual([profit.total.revenue, profit.total.cost, profit.total.profit], [3000, 2400, 600]);
assert.equal(profit.categories[0].key, 'Fans'); assert.equal(profit.categories[0].margin, 20);
const { warrantyEnd, reminderDue } = await bundle('frontend/src/services/schedules.ts');
assert.equal(warrantyEnd('2026-01-31', 1), '2026-02-28'); assert.equal(warrantyEnd('2024-01-31', 1), '2024-02-29'); assert.equal(warrantyEnd('2026-03-15', 24), '2028-03-15'); assert.equal(warrantyEnd('2026-03-15', 0), '');
assert.deepEqual(['2026-11-18', '2026-11-21', '2026-11-28', '2026-11-22', '2027-01-16', '2027-01-23'].map((day) => reminderDue('2026-11-21', day)), [true, true, true, false, true, false]);
assert.equal(reminderDue('', '2026-11-21'), false);
console.log('GST working files, profit, warranty dates and reminder schedule calculate correctly.');

// Forgiving search: word order, partial words, spacing, typos; numbers stay exact.
const { smartRank, smartFilter, smartMatch } = await bundle('frontend/src/services/smartSearch.ts');
const catalogue = ['6A Modular Switch', '16A Modular Switch', '2 Pin Top', 'Copper wire 1.5 sqmm', 'Fire alarm bell', 'પંખો 1200mm', 'Modular Socket 6A'];
assert.equal(smartRank(catalogue, '6a swtich', (x) => x)[0], '6A Modular Switch');
assert.ok(!smartRank(catalogue, '6a swtich', (x) => x).includes('16A Modular Switch'), '"6a" must not match "16A"');
assert.ok(smartMatch('2pin', '2 Pin Top') && smartMatch('2 pin', '2 Pin Top') && smartMatch('pin 2', '2 Pin Top'));
assert.ok(smartMatch('mod sw', 'Modular Switch') && smartMatch('swich', 'Modular Switch') && smartMatch('modlar', 'Modular Switch'));
assert.ok(smartMatch('90000', '+91 90000 00000') && smartMatch('9000000000', '+91 90000 00000'));
assert.ok(smartMatch('પંખો', 'પંખો 1200mm'));
assert.ok(!smartMatch('16a', '6A Modular Switch') && !smartMatch('9879', 'phone 98781'));
assert.deepEqual(smartFilter(catalogue, 'wire', (x) => x), ['Copper wire 1.5 sqmm'], 'typo matches only when nothing matches as typed');
assert.deepEqual(smartFilter(catalogue, '', (x) => x), catalogue);
console.log('Search finds "6A Modular Switch" from "6a swtich" and handles word order, spacing, partial words and numbers.');
