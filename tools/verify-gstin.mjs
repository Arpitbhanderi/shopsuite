import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.EMI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'shopsuite-gstin-'));
const { default: app } = await import('../backend/dist/app.js');
const { dispatch } = await import('../frontend/src/firebase/business-engine.js');
const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}/api`;
const stage = { store: {}, sequences: {}, load: async () => {}, loadDoc: async () => {}, query: async () => [] };
const gstin = '24AAAAA0000A1Z8';
try {
  for (const engine of ['server', 'browser']) {
    const call = async (method, url, body) => {
      if (engine === 'browser') return dispatch(method, url, body, stage, { role: 'owner' });
      const response = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: response.status, data: response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text() };
    };
    for (const kind of ['invoices', 'estimates']) for (const tax of ['inclusive', 'additional', 'zero']) {
      const body = { lines: [{ description: 'GSTIN print check', quantity: 1, rate: 118, gst_rate: tax === 'zero' ? 0 : 18, price_includes_gst: tax !== 'additional' }] };
      const created = await call('POST', `/${kind}`, body);
      assert.equal(created.status, 201, JSON.stringify(created.data));
      for (const paper of ['A4', 'A5']) for (const language of ['en', 'gu']) {
        const result = await call('GET', `/${kind}/${created.data.id}/print?paper=${paper}&language=${language}`);
        assert.equal(result.status, 200);
        assert.ok(result.data.includes(`<strong>GSTIN: ${gstin}</strong>`), `${engine} ${kind} ${tax} ${paper} ${language}`);
        if (tax !== 'additional') assert.ok(!result.data.includes('GST 18%:'));
      }
    }
    console.log(`${engine}: GSTIN visible across inclusive/additional/zero GST, invoices/estimates, A4/A5, English/Gujarati`);
  }
} finally {
  await new Promise(resolve => server.close(resolve));
}
