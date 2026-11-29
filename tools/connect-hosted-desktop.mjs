import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const url = new URL(process.argv[2]);
if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Provide the hosted HTTPS website origin');
// Never switch the desktop to a host that has not started successfully.
let ready = false;
for (const endpoint of ['/shopsuite-app.json', '/api/health']) {
  try {
    const response = await fetch(url.origin + endpoint, { signal: AbortSignal.timeout(15000), redirect: 'error' });
    const result = await response.json();
    if (response.ok && result.status === 'ok' && (result.mode === 'hosted' || (result.mode === 'firebase-free' && result.projectId === 'your-firebase-project'))) { ready = true; break; }
  } catch {}
}
if (!ready) throw new Error('The hosted shop is not ready');
const folder = process.env.EMI_DATA_DIR || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'EMI Manager');
mkdirSync(folder, { recursive: true });
writeFileSync(path.join(folder, 'hosted-server.json'), JSON.stringify({ url: url.origin }), { mode: 0o600 });
console.log('Hosted address saved. Close every old ShopSuite copy, then open the updated EXE. The old local data has been preserved.');
