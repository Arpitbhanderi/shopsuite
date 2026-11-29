// One-time migration: copy Firestore data into the local database file.
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import path from 'path';
import os from 'os';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const dataDir = process.env.EMI_DATA_DIR ||
  path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'EMI Manager');
const dataFile = path.join(dataDir, 'emi-data.json');

function toPlain(value) {
  if (value && typeof value.toDate === 'function') return value.toDate().toISOString();
  if (value && typeof value === 'object' && '_seconds' in value) {
    return new Date(value._seconds * 1000).toISOString();
  }
  if (Array.isArray(value)) return value.map(toPlain);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = toPlain(v);
    return out;
  }
  return value;
}

const serviceAccount = JSON.parse(
  readFileSync(path.join(__dirname, 'firebaseServiceAccountKey.json'), 'utf-8')
);
initializeApp({ credential: cert(serviceAccount), projectId: serviceAccount.project_id });
const db = getFirestore();

const store = {};
let total = 0;
for (const name of ['customers', 'emis', 'payments', 'products', 'reminders']) {
  const snapshot = await db.collection(name).get();
  store[name] = {};
  for (const doc of snapshot.docs) {
    store[name][doc.id] = toPlain(doc.data());
  }
  total += snapshot.size;
  console.log(`${name}: ${snapshot.size} records`);
}

if (total === 0) {
  console.log('Firebase is empty - nothing to migrate.');
  process.exit(0);
}

if (existsSync(dataFile)) {
  const backup = dataFile.replace(/\.json$/, `.backup-${Date.now()}.json`);
  writeFileSync(backup, readFileSync(dataFile));
  console.log(`Existing local data backed up to ${backup}`);
}

mkdirSync(dataDir, { recursive: true });
writeFileSync(dataFile, JSON.stringify(store, null, 2), 'utf-8');
console.log(`\nMigrated ${total} records to ${dataFile}`);
process.exit(0);
