// A scanned purchase bill must carry each line's item code and model number into
// stock: new products get them, products already in stock get the ones they lack,
// and a code the shop typed itself is never replaced. Made-up bill, no Gemini call.
import assert from 'node:assert/strict';
const { normalizeScan } = await import('../frontend/src/services/billScan.ts');
const { matchScannedProduct, missingProductCodes, newProductKey, productCode } = await import('../frontend/src/services/scanStock.ts');
const { dispatch } = await import('../frontend/src/firebase/business-engine.js');

// What Gemini returns for a made-up bill with an Item Code column and models inside the item names.
const scan = normalizeScan({
  document_type: 'purchase_bill', supplier_name: 'SAMPLE TRADERS', document_number: 'S-101', date: '2026-12-18',
  prices_include_gst: false, gst_summary_rate: 18, bill_total: 0,
  items: [
    { description: 'Sample 43 inch Smart TV SMP43TV01', brand: 'Sample', item_code: 'ST-4301', model_number: 'SMP43TV01', hsn_code: '85287217', quantity: 2, rate: 18000 },
    { description: 'Sample ceiling fan 1200mm', brand: 'Sample', item_code: 'SF 1200 BR', model_number: 'SF1200', hsn_code: '84145110', quantity: 4, rate: 1500 },
    { description: 'Sample LED bulb 9W', brand: '', item_code: '85395000', model_number: '', hsn_code: '85395000', quantity: 10, rate: 60 },
    { description: 'Sample LED bulb 9W', brand: '', item_code: '3', model_number: '', hsn_code: '', quantity: 5, rate: 60 },
    { description: 'Sample 43 inch Smart TV SMP43TV01', brand: 'Sample', item_code: 'ST-4301', model_number: 'SMP43TV01', hsn_code: '85287217', quantity: 1, rate: 18000 },
  ],
});
const [tv, fan, bulbHsn, bulbLineNo, tvAgain] = scan.items;
assert.equal(tv.item_code, 'ST-4301', 'item code is kept from the scan');
assert.equal(tv.model_number, 'SMP43TV01');
assert.equal(fan.item_code, 'SF 1200 BR');
assert.equal(bulbHsn.item_code, '', 'a code column that repeats the HSN code is not an item code');
assert.equal(bulbLineNo.item_code, '', 'a bare line number is not an item code');
assert.equal(productCode(' sf-1200 br '), 'SF1200BR');

// Matching against stock: the fan is already in stock with its model but no item code; nothing else is.
const stock = [
  { id: 'p-fan', name: 'Ceiling fan 1200', brand: 'Sample', model_number: 'SF-1200', sku: '', hsn_code: '', stock: 3 },
  { id: 'p-iron', name: 'Dry iron', brand: 'Sample', model_number: 'DI-750', sku: 'IRON750', hsn_code: '8516', stock: 1 },
];
assert.equal(matchScannedProduct(fan, stock).product_id, 'p-fan', 'matched by model number, ignoring the dash');
assert.equal(matchScannedProduct({ ...fan, model_number: '' , item_code: 'iron-750' }, stock).product_id, 'p-iron', 'matched by item code');
assert.equal(matchScannedProduct(tv, stock).product_id, 'new');
assert.deepEqual(missingProductCodes(stock[0], { sku: fan.item_code, model_number: fan.model_number, brand: fan.brand, hsn_code: fan.hsn_code }), { sku: 'SF 1200 BR', hsn_code: '84145110' }, 'only the codes the product lacks');
assert.deepEqual(missingProductCodes(stock[1], { sku: 'OTHER', model_number: 'OTHER', brand: 'Other', hsn_code: '9999' }), {}, 'never overwrites the shop’s own codes');
assert.equal(newProductKey({ sku: tv.item_code, model_number: tv.model_number }), newProductKey({ sku: tvAgain.item_code, model_number: tvAgain.model_number }), 'same TV twice on one bill is one product');
assert.equal(newProductKey({ sku: '', model_number: '' }), '');
assert.equal(newProductKey({ sku: '', model_number: '', name: 'Sample LED bulb 9W' }), newProductKey({ sku: '3x', model_number: '', name: 'sample led bulb 9w' }), 'no code: same name is the same product');

// Save the way the review screen does, through the browser shop engine.
const stage = { store: {}, sequences: {}, async load() {}, async loadDoc() {}, async query(n, f, v) { return Object.values(this.store[n] || {}).filter((r) => r[f] === v); } };
const call = async (method, route, body, status = method === 'POST' ? 201 : 200) => {
  const reply = await dispatch(method, route, body, stage, { role: 'owner' });
  assert.equal(reply.status, status, `${method} ${route}: ${JSON.stringify(reply.data)}`);
  return reply.data;
};
const fanProduct = await call('POST', '/products', { name: 'Ceiling fan 1200', brand: 'Sample', model_number: 'SF-1200', price: 2000, stock: 0 });
const lines = scan.items.map((item) => ({ ...item, name: item.description, sku: item.item_code, ...matchScannedProduct(item, [fanProduct]) }));
const created = new Map();
for (const l of lines) {
  if (l.product_id !== 'new') continue;
  const key = newProductKey(l);
  if (key && created.has(key)) { l.product_id = created.get(key); continue; }
  const p = await call('POST', '/products', { name: l.description, brand: l.brand, sku: l.sku, model_number: l.model_number, hsn_code: l.hsn_code, price: 0, cost_price: l.rate, stock: 0 });
  l.product_id = p.id;
  if (key) created.set(key, p.id);
}
const patch = missingProductCodes(fanProduct, lines[1]);
await call('PUT', `/products/${fanProduct.id}`, patch);
await call('POST', '/shop/purchases', {
  supplier: scan.supplier_name, reference: scan.document_number, date: scan.date, document_type: 'bill', scanned: true,
  lines: lines.map((l) => ({ product_id: l.product_id, quantity: l.quantity, cost_price: l.rate, discount: 0, gst_rate: l.gst_rate, hsn_code: l.hsn_code, price_includes_gst: false })),
});
const after = await call('GET', '/products');
const tvs = after.filter((p) => p.model_number === 'SMP43TV01');
assert.equal(tvs.length, 1, 'no duplicate product for the TV that appears twice');
assert.equal(tvs[0].sku, 'ST-4301', 'new product keeps the item code');
assert.equal(tvs[0].stock, 3, 'both TV lines add to the one product');
const fanAfter = after.find((p) => p.id === fanProduct.id);
assert.equal(fanAfter.sku, 'SF 1200 BR', 'existing product gets the item code it lacked');
assert.equal(fanAfter.model_number, 'SF-1200', 'and keeps the model the shop typed');
assert.equal(fanAfter.stock, 4);
assert.equal(after.length, 3, 'fan, TV and one bulb: the two uncoded bulb lines with the same name are one product');
assert.equal(after.find((p) => p.name === 'Sample LED bulb 9W').stock, 15);
console.log('PASS: scanned item codes and models reach stock, existing products get missing codes, no duplicate TV.');
