import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.EMI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'shopsuite-number-reuse-'));
const { default: app } = await import('../backend/dist/app.js');
const { dispatch } = await import('../frontend/src/firebase/business-engine.js');
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const store = {};
let numberQueries = 0;
const stage = { store, sequences: {}, async load() {}, async loadDoc() {}, async query(name, field, value) {
  numberQueries++;
  return Object.values(store[name] || {}).filter(row => row[field] === value);
} };
try {
  for (const mode of ['local', 'firebase-engine']) {
    async function request(method, url, body, expected = 201) {
      let reply;
      if (mode === 'local') {
        const response = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        reply = { status: response.status, data: await response.json() };
      } else {
        reply = await dispatch(method, url, body || {}, stage, { role: 'owner' });
        // Firebase adds this lookup key when committing a document.
        for (const name of ['invoices', 'estimates']) for (const doc of Object.values(store[name] || {})) doc._number_key = doc.number.toLowerCase();
      }
      assert.equal(reply.status, expected, JSON.stringify(reply.data));
      return reply.data;
    }
    const first = await request('POST', '/customers', { name: 'No phone customer' });
    const second = await request('POST', '/customers', { name: 'Another no phone customer', mobile: '   ' });
    assert.equal(first.mobile, ''); assert.equal(second.mobile, ''); assert.notEqual(first.id, second.id);
    await request('POST', '/customers', { name: '   ' }, 400);
    const withPhone = await request('POST', '/customers', { name: 'With phone', mobile: '9000000099' });
    await request('POST', '/customers', { name: 'Duplicate phone', mobile: '9000000099' }, 400);
    const cleared = await request('PUT', `/customers/${withPhone.id}`, { name: withPhone.name, mobile: '' }, 200);
    assert.equal(cleared.mobile, '');
    for (const kind of ['invoices', 'estimates']) {
      const body = { number: 'REUSE-001', customer_id: first.id, lines: [{ description: 'Test service', quantity: 1, rate: 100 }] };
      const original = await request('POST', `/${kind}`, body);
      assert.equal(original.customer_mobile, '');
      await request('POST', `/${kind}`, { ...body, number: 'reuse-001' }, 400);
      await request('DELETE', `/${kind}/${original.id}`, undefined, 200);
      const replacement = await request('POST', `/${kind}`, body);
      assert.notEqual(replacement.id, original.id); assert.equal(replacement.number, original.number);
      await request('POST', `/${kind}`, body, 400);
      const other = await request('POST', `/${kind}`, { ...body, number: 'OTHER-002' });
      await request('PUT', `/${kind}/${other.id}`, { number: 'REUSE-001' }, 400);
      await request('DELETE', `/${kind}/${replacement.id}`, undefined, 200);
      const renamed = await request('PUT', `/${kind}/${other.id}`, { number: 'REUSE-001' }, 200);
      assert.equal(renamed.number, original.number);
      const visible = await request('GET', `/${kind}`, undefined, 200);
      assert.equal(visible.filter(doc => doc.number.toLowerCase() === 'reuse-001').length, 1);
      if (mode === 'firebase-engine') assert.ok(store[kind][original.id].deleted_at, 'Deleted history must be preserved');
    }
    console.log(`PASS: ${mode}: optional mobiles, multiple customers without phones, clear mobile, invoice/estimate number reuse on create/edit, and active duplicates rejected.`);
  }
  assert.ok(numberQueries > 0, 'Firebase number lookup was exercised');
} finally { server.close(); }
