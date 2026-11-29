import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const root = mkdtempSync(path.join(os.tmpdir(), 'shopsuite-hosted-'));
process.env.EMI_DATA_DIR = path.join(root, 'seed');
const { provisionOwner } = await import('../backend/dist/security/access.js');
await provisionOwner('owner@test.example', 'Hosted-Test-12345');
const seed = path.join(root, 'migration.json');
writeFileSync(seed, JSON.stringify({ format: 'shopsuite-hosted-v1', store: { customers: { original: { id: 'original', name: 'Migrated customer' } } }, access: JSON.parse(readFileSync(path.join(process.env.EMI_DATA_DIR, 'access.json'))) }));
const env = { ...process.env, HOSTED_MODE: '1', PUBLIC_URL: 'https://shop.example', PORT: '0', EMI_DATA_DIR: path.join(root, 'disk'), PERSISTENT_STORAGE: '1', INITIAL_SHOP_FILE: seed, FIREBASE_CONFIG_PATH: path.join(root, 'no-firebase.json') };
let processHandle;
async function start(extra = {}) {
  const child = spawn(process.execPath, ['backend/dist/server.js'], { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Hosted startup timeout: ' + output)), 10000);
    child.stdout.on('data', data => { output += data; const match = output.match(/Server running on http:\/\/localhost:(\d+)/); if (match) { clearTimeout(timer); resolve(Number(match[1])); } });
    child.stderr.on('data', data => { output += data; });
    child.once('exit', code => { clearTimeout(timer); reject(new Error('Startup refused (' + code + '): ' + output)); });
  });
  return { child, ready };
}
async function stop(child) { const done = new Promise(resolve => child.once('exit', resolve)); child.kill(); await done; }
// Hosted startup log must report the actual listener port, including port zero.
try {
  const first = await start(); processHandle = first.child;
  let base = 'http://127.0.0.1:' + await first.ready + '/api';
  async function request(route, body, cookie = '', origin = 'https://shop.example') {
    return fetch(base + route, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: origin }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }
  assert.equal((await (await request('/health')).json()).mode, 'hosted');
  assert.equal((await request('/customers')).status, 401);
  const login = await request('/access/login', { email: 'owner@test.example', password: 'Hosted-Test-12345' });
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /; Secure/i);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await request('/customers', undefined, cookie)).json())[0].name, 'Migrated customer');
  assert.equal((await request('/customers', { name: 'Wrong origin' }, cookie, 'https://evil.example')).status, 403);
  const added = await request('/customers', { name: 'Hosted customer', mobile: '9000000000', address: 'Demo Town' }, cookie);
  assert.equal(added.status, 201);
  const pairing = await (await request('/devices', undefined, cookie)).json();
  assert.equal(pairing.mode, 'hosted');
  const code = JSON.parse(Buffer.from(pairing.addresses[0].code, 'base64url'));
  assert.equal(code.url, 'https://shop.example'); assert.equal(code.fingerprint, '');
  await stop(processHandle); processHandle = null;
  const second = await start(); processHandle = second.child;
  base = 'http://127.0.0.1:' + await second.ready + '/api';
  assert.equal((await request('/access/me', undefined, cookie)).status, 200);
  assert.equal((await (await request('/customers', undefined, cookie)).json()).length, 2);
  await stop(processHandle); processHandle = null;
  const bad = await start({ EMI_DATA_DIR: path.join(root, 'ephemeral'), PERSISTENT_STORAGE: '0' });
  await assert.rejects(bad.ready, /permanent data disk/);
  const require = createRequire(import.meta.url);
  const { hostedUrl } = require('../electron/hosted-config.cjs');
  const config = path.join(root, 'client'); mkdirSync(config);
  assert.equal(hostedUrl(config), null);
  writeFileSync(path.join(config, 'hosted-server.json'), JSON.stringify({ url: 'https://shop.example' }));
  assert.equal(hostedUrl(config), 'https://shop.example');
  writeFileSync(path.join(config, 'hosted-server.json'), JSON.stringify({ url: 'http://shop.example' }));
  assert.throws(() => hostedUrl(config), /HTTPS/);
  console.log('PASS: private migration, hosted TLS cookies, authentication, CSRF, phone pairing, permanent records and saved login across fresh server processes, unsafe storage and desktop URL rejection.');
} finally { if (processHandle) await stop(processHandle); }
