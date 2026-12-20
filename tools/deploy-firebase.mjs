import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { initializeApp, cert } from 'firebase-admin/app';
import { getSecurityRules } from 'firebase-admin/security-rules';
const require = createRequire(import.meta.url);
const { GoogleAuth } = require('../node_modules/firebase-admin/node_modules/google-auth-library');
const root = path.resolve(import.meta.dirname, '..');
const project = 'your-firebase-project';
// Every hosting site of the project gets the same build: the original address
// (the Android SMS gateway is tied to it) and the short shopsuite.web.app.
const sites = [project, 'shopsuite'];
async function deploy() {
  if (process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_AUTH_EMULATOR_HOST) throw new Error('Deployment cannot use emulator settings');
  const key = JSON.parse(fs.readFileSync(path.join(root, 'backend/firebaseServiceAccountKey.json'), 'utf8'));
  if (key.project_id !== project) throw new Error('Unexpected credential project');
  const files = {}, compressed = new Map();
  function scan(dir, prefix = '') {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('Symlinks cannot be deployed');
      const name = prefix + '/' + entry.name;
      if (entry.isDirectory()) scan(path.join(dir, entry.name), name);
      else {
        const raw = fs.readFileSync(path.join(dir, entry.name));
        if (/serviceaccount|\.pem$|\.p12$/i.test(name) || raw.includes(Buffer.from('-----BEGIN PRIVATE KEY-----')) || raw.includes(Buffer.from('ShopSuite@299211'))) throw new Error('Sensitive file in hosting output');
        const zipped = gzipSync(raw, { level: 9 });
        const hash = createHash('sha256').update(zipped).digest('hex');
        files[name] = hash; compressed.set(hash, zipped);
      }
    }
  }
  if (!process.argv.includes('--rules-only')) {
    scan(path.join(root, 'frontend/dist-firebase'));
    if (!files['/index.html'] || !files['/shopsuite-app.json']) throw new Error('Incomplete hosting build');
  }
  const rulesOnly = process.argv.includes('--rules-only'), hostingOnly = process.argv.includes('--hosting-only');
  // The website goes first: the rules expect the current app's audit entries, so
  // publishing rules before the app would refuse saves from the previous app.
  if (!rulesOnly) for (const site of sites) await publishHosting(key, files, compressed, site);
  if (!hostingOnly) {
    initializeApp({ credential: cert(key) });
    await getSecurityRules().releaseFirestoreRulesetFromSource(fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8'));
    console.log('Firestore access rules published');
  }
}
async function publishHosting(key, files, compressed, site) {
  const client = await new GoogleAuth({ credentials: key, scopes: ['https://www.googleapis.com/auth/cloud-platform'] }).getClient();
  const base = 'https://firebasehosting.googleapis.com/v1beta1';
  const request = async (method, url, data) => (await client.request({ method, url, data })).data;
  // Security headers come from firebase.json so the CLI and this script publish the same policy.
  const configured = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8')).hosting.headers.flatMap(rule => rule.headers).map(h => [h.key, h.value]));
  if (!configured['Content-Security-Policy']) throw new Error('firebase.json is missing the Content-Security-Policy header');
  const version = await request('POST', `${base}/sites/${site}/versions`, { config: {
    rewrites: [{ glob: '**', path: '/index.html' }],
    headers: [{ glob: '**', headers: { ...configured, 'Cache-Control': 'no-store,max-age=0' } }]
  } });
  const uploads = await request('POST', `${base}/${version.name}:populateFiles`, { files });
  await Promise.all((uploads.uploadRequiredHashes || []).map(hash => client.request({ method: 'POST', url: `${uploads.uploadUrl}/${hash}`, data: compressed.get(hash), headers: { 'Content-Type': 'application/octet-stream' } })));
  await request('PATCH', `${base}/${version.name}?update_mask=status`, { status: 'FINALIZED' });
  const release = await request('POST', `${base}/sites/${site}/releases?versionName=${version.name}`, {});
  fs.writeFileSync(path.join(root, site === project ? '.test-data/firebase-release.json' : `.test-data/firebase-release-${site}.json`), JSON.stringify({ version: version.name, releaseTime: release.releaseTime, url: `https://${site}.web.app` }, null, 2));
  console.log(`Published ${Object.keys(files).length} files: https://${site}.web.app`);
}
deploy().catch(error => { console.error('Deployment failed:', error.response?.status || '', error.message); process.exitCode = 1; });
