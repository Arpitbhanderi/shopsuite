// The Demo Electronics bill no. 337 (7-Nov-26) that showed a wrong total:
// 25 x 1,271.19 less 8.25% per line, CGST 9% + SGST 9%, round off (-)0.68 = 68,812.00.
// Feeds what Gemini reads from it through the scan clean-up and the purchase engine.
import assert from 'node:assert/strict';
const { normalizeScan } = await import('../frontend/src/services/billScan.ts');
const { documentTotals } = await import('../frontend/src/services/tax.ts');
const { dispatch } = await import('../frontend/src/firebase/business-engine.js');

const item = (description) => ({ description, hsn_code: '85044040', quantity: 25, unit: 'PICS', rate: 1271.19, discount_percent: 8.25, amount: 29157.92, gst_rate: 0 });
const read = (overrides = {}) => normalizeScan({
  document_type: 'purchase_bill', supplier_name: 'DEMO ELECTRONICS SUPPLIES', supplier_gstin: '24BBBBB1111B1Z5',
  supplier_address: 'Plot 1, Industrial Estate, Demo City, Gujarat', supplier_email: 'supplier@example.com',
  document_number: '337', date: '2026-11-07', prices_include_gst: false, items: [item('STABILIZER.(HL-60).'), item('STABILIZER.(SR-50 W/M).')],
  bill_total: 68812, round_off: -0.68, gst_summary_rate: 18, ...overrides,
});
const scan = read();
for (const line of scan.items) {
  assert.equal(line.discount, 2621.83, 'discount from the printed amount');
  assert.equal(line.gst_rate, 18, 'GST from the tax summary, not 0 and not the 8.25 discount');
}
// Gemini misreading the Disc. % column as GST is corrected too.
assert.equal(read({ items: [{ ...item('A'), gst_rate: 8.25 }] }).items[0].gst_rate, 18);
const itemsTotal = documentTotals(scan.items.map((l) => ({ quantity: l.quantity, rate: l.rate, discount: l.discount, gst_rate: l.gst_rate, price_includes_gst: false }))).total;
const roundOff = Math.round((scan.bill_total - itemsTotal) * 100) / 100; // what the review screen fills in
console.log(`items ${itemsTotal} + round off ${roundOff} = ${scan.bill_total} (paper round off ${scan.round_off})`);
assert.ok(Math.abs(roundOff) <= 2);

const stage = { store: {}, sequences: {}, async load() {}, async loadDoc() {}, async query(n, f, v) { return Object.values(this.store[n] || {}).filter((r) => r[f] === v); } };
const call = async (method, route, body, status = method === 'POST' ? 201 : 200) => {
  const reply = await dispatch(method, route, body, stage, { role: 'owner' });
  assert.equal(reply.status, status, `${method} ${route}: ${JSON.stringify(reply.data)}`);
  return reply.data;
};
const products = [];
for (const l of scan.items) products.push(await call('POST', '/products', { name: l.description, price: 1500, gst_rate: 18, stock: 0 }));
const purchase = await call('POST', '/shop/purchases', {
  supplier: scan.supplier_name, supplier_gstin: scan.supplier_gstin, reference: scan.document_number, date: scan.date, document_type: 'bill', scanned: true, round_off: roundOff,
  lines: scan.items.map((l, i) => ({ product_id: products[i].id, quantity: l.quantity, cost_price: l.rate, discount: l.discount, gst_rate: l.gst_rate, hsn_code: l.hsn_code, price_includes_gst: false })),
});
assert.equal(purchase.taxable_total, 58315.84, 'taxable value as printed');
assert.equal(purchase.total, 68812, 'saved total equals the paper');
const stock = await call('GET', '/products');
assert.equal(stock[0].stock, 25);
assert.equal(stock[0].cost_price, 1166.32, 'cost price is after the 8.25% discount');
await call('POST', '/suppliers/profile', { name: scan.supplier_name, gstin: scan.supplier_gstin, address: scan.supplier_address, mobile: '', contact: '', visit_day: '', next_visit: '', notes: `Email: ${scan.supplier_email}` });
const supplier = (await call('GET', '/suppliers')).find((s) => s.name === scan.supplier_name);
assert.equal(supplier.balance, 68812, 'amount owed equals the paper');
assert.equal(supplier.gstin, '24BBBBB1111B1Z5');
assert.match(supplier.address, /Industrial Estate/);
// Limits: discount above the line amount, absurd round off.
await call('POST', '/shop/purchases', { supplier: 'X', date: scan.date, lines: [{ product_id: products[0].id, quantity: 1, cost_price: 10, discount: 11 }] }, 400);
await call('POST', '/shop/purchases', { supplier: 'X', date: scan.date, round_off: 50, lines: [{ product_id: products[0].id, quantity: 1, cost_price: 10 }] }, 400);
console.log('PASS: bill 337 saves as 68,812.00 with 8.25% discount, 18% GST from the summary, round off, net cost 1,166.32 and supplier details.');
