// Firebase cloud backup for the local database.
// Local file is the source of truth; every change is mirrored to Firestore in
// the background (debounced). On a fresh device with an empty local database,
// data is restored from Firestore automatically at startup.
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, Firestore } from 'firebase-admin/firestore';
import path from 'path';
import { readFileSync, existsSync, writeFileSync, renameSync } from 'fs';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import os from 'os';
import { onSave, getStoreSnapshot, isStoreEmpty, replaceStore, getDataDir } from './localdb.js';
import { createSnapshot, setSnapshotCloudState } from './backupHistory.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BACKUP_COLLECTIONS = ['customers', 'emis', 'payments', 'products', 'reminders', 'invoices', 'estimates', 'invoice_payments', 'purchases', 'stock_movements', 'repairs', 'shop_settings', 'sales_returns', 'expenses', 'cash_closings', 'supplier_payments','supplier_profiles','supplier_visits','supplier_tasks','supplier_returns','khata_entries','serial_units', 'customer_visits'];
const COLLECTIONS = BACKUP_COLLECTIONS;
const cloudName = (name: string) => (process.env.FIREBASE_BACKUP_PREFIX || '') + name;
const DEBOUNCE_MS = 5_000;
const RETRY_MS = 120_000;

export interface BackupStatus {
  enabled: boolean;
  state: 'disabled' | 'synced' | 'syncing' | 'pending' | 'error';
  lastSyncAt: string | null;
  lastError: string | null;
}

const status: BackupStatus = {
  enabled: false,
  state: 'disabled',
  lastSyncAt: null,
  lastError: null,
};

// Request replay records are device-local bookkeeping, not shop data.
const LOCAL_ONLY = new Set(['_requests']);
const fingerprint = (value: unknown) => createHash('sha1').update(JSON.stringify(value)).digest('hex');
const syncStateFile = () => path.join(getDataDir(), 'cloud-sync-state.json');
function readSyncState(): Record<string, string> | null {
  try {
    const saved = JSON.parse(readFileSync(syncStateFile(), 'utf-8'));
    return saved.prefix === (process.env.FIREBASE_BACKUP_PREFIX || '') && saved.docs && typeof saved.docs === 'object' ? saved.docs : null;
  } catch { return null; }
}
function writeSyncState(docs: Record<string, string>) {
  const file = syncStateFile();
  writeFileSync(file + '.tmp', JSON.stringify({ prefix: process.env.FIREBASE_BACKUP_PREFIX || '', at: new Date().toISOString(), docs }));
  renameSync(file + '.tmp', file);
}

let db: Firestore | null = null;
let debounceTimer: NodeJS.Timeout | null = null;
let pushing = false;
let pushQueued = false;

export function getBackupStatus(): BackupStatus {
  return { ...status };
}

export function initCloudBackup(): boolean {
  const keyPath = process.env.FIREBASE_CONFIG_PATH ||
    path.join(__dirname, '../../firebaseServiceAccountKey.json');
  if (!existsSync(keyPath)) {
    console.log('Cloud backup disabled: no firebaseServiceAccountKey.json found');
    return false;
  }
  try {
    const serviceAccount = JSON.parse(readFileSync(keyPath, 'utf-8'));
    if (getApps().length === 0) {
      initializeApp({ credential: cert(serviceAccount), projectId: serviceAccount.project_id });
    }
    db = getFirestore();
    db.settings({ ignoreUndefinedProperties: true });
    status.enabled = true;
    status.state = 'pending';
    onSave(schedulePush);
    schedulePush();
    // Retry loop so temporary internet loss heals itself
    setInterval(() => {
      if (status.state === 'pending' || status.state === 'error') void pushNow();
    }, RETRY_MS).unref?.();
    console.log('✓ Cloud backup to Firebase enabled');
    return true;
  } catch (error) {
    status.lastError = String(error instanceof Error ? error.message : error);
    status.state = 'error';
    console.error('Cloud backup disabled:', error);
    return false;
  }
}

function schedulePush(): void {
  if (!status.enabled) return;
  if (pushing) { pushQueued = true; return; }
  status.state = 'pending';
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { void pushNow(); }, DEBOUNCE_MS);
  debounceTimer.unref?.();
}

export async function pushNow(): Promise<BackupStatus> {
  if (!status.enabled || !db) return getBackupStatus();
  if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
  if (pushing) { pushQueued = true; return getBackupStatus(); }
  // Never mirror an empty store over cloud data (e.g. fresh device pre-restore)
  if (isStoreEmpty()) { status.state = 'pending'; return getBackupStatus(); }

  pushing = true;
  status.state = 'syncing';
  const watchdog = setTimeout(() => {
    status.state = 'error';
    status.lastError = 'Firebase has not responded within 45 seconds. Local data is safe; waiting for the connection to recover.';
  }, 45_000);
  let snapshotId = '';
  try {
    const store = JSON.parse(JSON.stringify(getStoreSnapshot()));
    snapshotId = createSnapshot('Before Firebase backup', store).id;
    const names = [...new Set([...COLLECTIONS, ...Object.keys(store)])].filter((name) => !LOCAL_ONLY.has(name));
    // Only records that changed since the last successful backup are written.
    // Without a saved state (first run, or another prefix) the cloud is mirrored once in full.
    const previous = readSyncState();
    const next: Record<string, string> = {};
    for (const name of names) {
      const local = store[name] || {};
      type Op = { type: 'set' | 'delete'; id: string };
      const ops: Op[] = [];
      for (const [id, data] of Object.entries(local)) {
        const key = name + '/' + id, hash = fingerprint(data);
        next[key] = hash;
        if (!previous || previous[key] !== hash) ops.push({ type: 'set', id });
      }
      if (previous) {
        for (const key of Object.keys(previous)) if (key.startsWith(name + '/') && !(key.slice(name.length + 1) in local)) ops.push({ type: 'delete', id: key.slice(name.length + 1) });
      } else {
        for (const ref of await db.collection(cloudName(name)).listDocuments()) if (!(ref.id in local)) ops.push({ type: 'delete', id: ref.id });
      }

      for (let i = 0; i < ops.length; i += 400) {
        const batch = db.batch();
        for (const op of ops.slice(i, i + 400)) {
          const ref = db.collection(cloudName(name)).doc(op.id);
          if (op.type === 'set') batch.set(ref, local[op.id]);
          else batch.delete(ref);
        }
        await batch.commit();
      }
    }
    writeSyncState(next);
    await db.collection(cloudName('backups')).doc('meta').set({
      updated_at: new Date().toISOString(),
      device: os.hostname(),
      counts: Object.fromEntries(
        names.map((n) => [n, Object.keys(store[n] || {}).length])
      ),
    });
    status.state = 'synced';
    status.lastSyncAt = new Date().toISOString();
    status.lastError = null;
    setSnapshotCloudState(snapshotId, 'synced');
  } catch (error: any) {
    status.state = 'error';
    status.lastError = String(error?.message || error);
    if(snapshotId) setSnapshotCloudState(snapshotId, 'error');
    console.error('Cloud backup failed (will retry):', status.lastError);
  } finally {
    clearTimeout(watchdog);
    pushing = false;
    if (pushQueued) {
      pushQueued = false;
      schedulePush();
    }
  }
  return getBackupStatus();
}

// On a fresh/empty database, pull everything from Firebase (new device, or
// recovery after a crash). Local data, when present, always wins.
export async function restoreFromCloudIfEmpty(): Promise<boolean> {
  if (!status.enabled || !db || !isStoreEmpty()) return false;
  try {
    const restored: Record<string, Record<string, any>> = {};
    let total = 0;
    const meta = await db.collection(cloudName('backups')).doc('meta').get();
    const names = [...new Set([...COLLECTIONS, ...Object.keys(meta.data()?.counts || {})])];
    for (const name of names) {
      const snapshot = await db.collection(cloudName(name)).get();
      restored[name] = {};
      for (const doc of snapshot.docs) {
        restored[name][doc.id] = toPlain(doc.data());
      }
      total += snapshot.size;
    }
    if (total === 0) return false;
    replaceStore(restored);
    status.state = 'synced';
    status.lastSyncAt = new Date().toISOString();
    console.log(`✓ Restored ${total} records from Firebase cloud backup`);
    return true;
  } catch (error) {
    console.error('Cloud restore failed (starting with empty database):', error);
    return false;
  }
}

function toPlain(value: any): any {
  if (value && typeof value.toDate === 'function') return value.toDate().toISOString();
  if (value && typeof value === 'object' && '_seconds' in value) {
    return new Date(value._seconds * 1000).toISOString();
  }
  if (Array.isArray(value)) return value.map(toPlain);
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) out[k] = toPlain(v);
    return out;
  }
  return value;
}
