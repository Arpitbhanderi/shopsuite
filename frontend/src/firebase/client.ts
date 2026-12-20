import { initializeApp, deleteApp } from 'firebase/app';
import QRCode from 'qrcode';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  setPersistence,
  browserLocalPersistence,
  inMemoryPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  sendPasswordResetEmail,
  connectAuthEmulator,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  collection,
  getDocFromServer,
  getDocsFromServer,
  onSnapshot,
  runTransaction,
  setDoc,
  writeBatch,
  connectFirestoreEmulator,
  query,
  where,
  orderBy,
  limit,
} from 'firebase/firestore';
import type { InternalAxiosRequestConfig, AxiosResponse } from 'axios';
import config from './config.json';
import { smsRequest } from './sms';
import { documentShareRequest } from './documentShares';
import { dispatch } from './business-engine';

const app = initializeApp(config, 'shopsuite-free');
const auth = getAuth(app),
  db = getFirestore(app);
export function watchSmsState(next: (state: { gateway: any; messages: any[] }) => void, error: (error: Error) => void) {
  let gateway: any = null,
    messages: any[] = [];
  const publish = () => next({ gateway, messages });
  const g = onSnapshot(
    doc(db, '_sms_gateway', 'config'),
    (snapshot) => {
      gateway = snapshot.data() || null;
      publish();
    },
    error,
  );
  const m = onSnapshot(
    query(collection(db, '_sms_messages'), orderBy('created_at', 'desc'), limit(100)),
    (snapshot) => {
      messages = snapshot.docs.map((d) => ({ ...d.data(), id: d.id }));
      publish();
    },
    error,
  );
  return () => {
    g();
    m();
  };
}
export function watchDocumentShares(next: (shares: any[]) => void, error: (error: Error) => void) {
  return onSnapshot(
    query(collection(db, '_document_shares'), where('created_by', '==', auth.currentUser!.uid), limit(100)),
    (snapshot) =>
      next(
        snapshot.docs
          .map((d) => ({ ...d.data(), id: d.id }))
          .sort((a: any, b: any) => (b.created_at?.seconds || 0) - (a.created_at?.seconds || 0)),
      ),
    error,
  );
}
/** Calls a Cloud Function (Mumbai region) as the signed-in staff member. */
export async function callFunction(name: string, data: any) {
  const { getFunctions, httpsCallable } = await import('firebase/functions');
  try {
    return (await httpsCallable(getFunctions(app, 'asia-south1'), name, { timeout: 120_000 })(data)).data as any;
  } catch (error: any) {
    throw Object.assign(new Error(error?.message || 'Could not reach the server'), { code: error?.code });
  }
}

export const emulatorBindings =
  import.meta.env.DEV && import.meta.env.VITE_FIREBASE_EMULATORS === '1'
    ? { db, doc, setDoc, getDocFromServer, runTransaction }
    : null;
if (import.meta.env.DEV && import.meta.env.VITE_FIREBASE_EMULATORS === '1' && location.hostname === 'localhost') {
  connectAuthEmulator(auth, 'http://localhost:9098', { disableWarnings: true });
  connectFirestoreEmulator(db, 'localhost', 8089);
}
const metadata = doc(db, '_spark_shop', 'main');
const names = [
  'customers',
  'emis',
  'payments',
  'products',
  'reminders',
  'invoices',
  'estimates',
  'invoice_payments',
  'purchases',
  'stock_movements',
  'repairs',
  'shop_settings',
  'sales_returns',
  'expenses',
  'cash_closings',
  'supplier_payments',
  'supplier_profiles',
  'supplier_visits',
  'supplier_tasks',
  'supplier_returns',
  'khata_entries',
  'serial_units',
  'customer_visits',
];
type Staff = { id: string; email: string; name: string; role: string; active: boolean; version: number };
let staff: Staff | null = null,
  revision: number | null = null,
  updatedAt: string | null = null,
  liveError = '';
let stopProfile: (() => void) | null = null,
  stopMetadata: (() => void) | null = null;
let sequences: Record<string, number> = {},
  viewRevision = 0;
let connectionQr = '';
const collectionWatchers = new Map<string, () => void>();
const cache = new Map<string, Record<string, any>>();
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const rows = (name: string) => collection(db, '_spark_shop', 'main', name);
const record = (name: string, id: string) => doc(db, '_spark_shop', 'main', name, id);
function failure(status: number, message: string): never {
  throw Object.assign(new Error(message), { shopStatus: status });
}
// The last confirmed staff profile for this device. When the phone reopens the
// app before its connection is up, the saved Firebase login opens with this
// profile instead of showing the sign-in form; the live staff watcher still
// signs the device out if the account is disabled or changed.
const profileKey = (uid: string) => 'shopsuite-staff-profile:' + uid;
function rememberProfile(value: Staff) {
  try {
    localStorage.setItem(profileKey(value.id), JSON.stringify(value));
  } catch {
    /* storage full or blocked: startup just needs the connection */
  }
}
function forgetProfiles() {
  for (const key of Object.keys(localStorage))
    if (key.startsWith('shopsuite-staff-profile:')) localStorage.removeItem(key);
}
function savedProfile(uid: string): Staff | null {
  try {
    const value = JSON.parse(localStorage.getItem(profileKey(uid)) || 'null');
    return value?.id === uid && value.active ? value : null;
  } catch {
    return null;
  }
}
async function profile() {
  if (!auth.currentUser) failure(401, 'Please sign in.');
  const uid = auth.currentUser.uid;
  let snapshot;
  try {
    snapshot = await Promise.race([
      getDocFromServer(doc(db, '_spark_staff', uid)),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(Object.assign(new Error('Connection timed out'), { code: 'unavailable' })), 12000),
      ),
    ]);
  } catch (error: any) {
    const code = String(error?.code || '').replace(/^firestore\//, '');
    const offline = ['unavailable', 'deadline-exceeded', 'unknown'].includes(code) || !navigator.onLine;
    const saved = offline ? savedProfile(uid) : null;
    if (!saved) throw error;
    staff = saved;
    return staff;
  }
  const value = snapshot.data() as Staff | undefined;
  if (!value?.active) {
    localStorage.removeItem(profileKey(uid));
    failure(401, 'Your staff account is disabled or has not been approved.');
  }
  staff = { ...value, id: uid };
  rememberProfile(staff);
  return staff;
}
function watch(userId: string) {
  collectionWatchers.forEach((stop) => stop());
  collectionWatchers.clear();
  sequences = {};
  viewRevision = 0;
  stopProfile?.();
  stopMetadata?.();
  cache.clear();
  revision = null;
  liveError = '';
  const key = 'shopsuite-staff-version:' + userId;
  stopProfile = onSnapshot(
    doc(db, '_spark_staff', userId),
    (snapshot) => {
      const next = snapshot.data() as Staff | undefined;
      if (!next?.active) {
        forgetProfiles();
        void signOut(auth);
        window.dispatchEvent(new Event('shopsuite-signed-out'));
        return;
      }
      const saved = localStorage.getItem(key);
      if (saved && Number(saved) !== next.version) {
        forgetProfiles();
        void signOut(auth);
        window.dispatchEvent(new Event('shopsuite-signed-out'));
        return;
      }
      localStorage.setItem(key, String(next.version));
      staff = { ...next, id: userId };
      rememberProfile(staff);
    },
    (error) => {
      liveError = error.message;
    },
  );
  stopMetadata = onSnapshot(
    metadata,
    { includeMetadataChanges: true },
    (snapshot) => {
      if (!snapshot.exists()) {
        liveError = 'The shop records have not been migrated yet.';
        return;
      }
      const data = snapshot.data();
      revision = data.revision;
      sequences = data.sequences || {};
      updatedAt = data.updated_at;
      liveError = snapshot.metadata.fromCache ? 'Waiting for Firebase connection' : '';
    },
    (error) => {
      liveError = error.message;
    },
  );
}
const ready = (async () => {
  await setPersistence(auth, browserLocalPersistence);
  await new Promise<void>((resolve) => {
    let first = true;
    onAuthStateChanged(auth, (user) => {
      if (user) watch(user.uid);
      else {
        staff = null;
        revision = null;
        cache.clear();
        collectionWatchers.forEach((stop) => stop());
        collectionWatchers.clear();
        stopProfile?.();
        stopMetadata?.();
        stopProfile = stopMetadata = null;
      }
      if (first) {
        first = false;
        resolve();
      }
    });
  });
})();
function publicStaff(value: Staff) {
  const { version: _version, ...result } = value;
  return result;
}
function allowed(method: string, url: string) {
  if (!staff) return false;
  const role = staff.role;
  if (role === 'owner') return true;
  if (url.startsWith('/sms/'))
    return ['manager', 'cashier'].includes(role) && !(method === 'PUT' && url === '/sms/gateway');
  if (url.startsWith('/document-shares')) return ['manager', 'cashier'].includes(role);
  if (url === '/sync/revision' || url === '/sync/status' || url === '/access/me' || url === '/access/logout')
    return true;
  if (
    url.startsWith('/access/') ||
    url.startsWith('/sync/') ||
    url === '/devices' ||
    url === '/audit' ||
    method === 'DELETE' ||
    (url === '/shop/settings' && method !== 'GET')
  )
    return false;
  if (role === 'manager') return true;
  if (role === 'technician')
    return (
      url.startsWith('/shop/repairs') ||
      (method === 'GET' && (url.startsWith('/products') || url.startsWith('/customers') || url === '/shop/settings'))
    );
  return (
    url.startsWith('/customers') ||
    (url.startsWith('/invoices') && !url.endsWith('/return')) ||
    url.startsWith('/estimates') ||
    url.startsWith('/payments') ||
    (method === 'GET' &&
      (url.startsWith('/products') ||
        url.startsWith('/emis') ||
        url === '/shop/settings' ||
        url.startsWith('/shop/next-number') ||
        url === '/shop/credit-accounts' ||
        url === '/shop/overview'))
  );
}
async function fetchRows(name: string) {
  const snapshot = await getDocsFromServer(rows(name));
  return Object.fromEntries(snapshot.docs.map((item) => [item.id, item.data()]));
}
function stage(fresh: boolean) {
  const store: Record<string, Record<string, any>> = {},
    before: Record<string, Record<string, any>> = {};
  const pending = new Map<string, Promise<void>>();
  const loadedDocs = new Set<string>();
  const pendingDocs = new Map<string, Promise<void>>();
  const pendingQueries = new Map<string, Promise<void>>();
  const context: any = {
    store,
    before,
    sequences: clone(sequences),
    async load(name: string) {
      if (!names.includes(name)) throw Error('Unknown shop collection');
      if (!pending.has(name))
        pending.set(
          name,
          (async () => {
            const data = !fresh && cache.has(name) ? cache.get(name)! : await fetchRows(name);
            const local = store[name] || {},
              original = before[name] || {};
            before[name] = clone(data);
            store[name] = clone(data);
            for (const id of loadedDocs)
              if (id.startsWith(name + '/')) {
                const key = id.slice(name.length + 1);
                if (JSON.stringify(local[key]) !== JSON.stringify(original[key])) {
                  if (local[key] === undefined) delete store[name][key];
                  else store[name][key] = local[key];
                }
              }
            if (!fresh) {
              cache.set(name, clone(data));
              if (!collectionWatchers.has(name))
                collectionWatchers.set(
                  name,
                  onSnapshot(
                    rows(name),
                    (snapshot) => {
                      cache.set(name, Object.fromEntries(snapshot.docs.map((item) => [item.id, item.data()])));
                      viewRevision++;
                    },
                    (error) => {
                      liveError = error.message;
                    },
                  ),
                );
            }
          })(),
        );
      await pending.get(name);
    },
    async loadWhere(name: string, field: string, value: any) {
      // Reads use the live cache. A write reads only the records that match, not
      // the whole collection; the revision check in the transaction keeps it consistent.
      if (!fresh || pending.has(name)) return context.load(name);
      if (!names.includes(name)) throw Error('Unknown shop collection');
      const key = name + '?' + field + '=' + JSON.stringify(value);
      if (!pendingQueries.has(key))
        pendingQueries.set(
          key,
          (async () => {
            const snapshot = await getDocsFromServer(query(rows(name), where(field, '==', value)));
            store[name] ||= {};
            before[name] ||= {};
            for (const item of snapshot.docs) {
              const docKey = name + '/' + item.id;
              if (loadedDocs.has(docKey)) continue; // a staged change in this request wins
              store[name][item.id] = clone(item.data());
              before[name][item.id] = clone(item.data());
              loadedDocs.add(docKey);
              pendingDocs.set(docKey, Promise.resolve());
            }
          })(),
        );
      await pendingQueries.get(key);
    },
    async loadDoc(name: string, id: string) {
      if (!names.includes(name)) throw Error('Unknown shop collection');
      if (pending.has(name)) {
        await pending.get(name);
        return;
      }
      const key = name + '/' + id;
      if (!pendingDocs.has(key))
        pendingDocs.set(
          key,
          (async () => {
            const value =
              !fresh && cache.has(name) ? cache.get(name)![id] : (await getDocFromServer(record(name, id))).data();
            store[name] ||= {};
            before[name] ||= {};
            if (value !== undefined) {
              store[name][id] = clone(value);
              before[name][id] = clone(value);
            }
            loadedDocs.add(key);
          })(),
        );
      await pendingDocs.get(key);
    },
    async query(name: string, field: string, value: any) {
      const snapshot = await getDocsFromServer(query(rows(name), where(field, '==', value)));
      return snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
    },
  };
  return context;
}
async function fingerprint(value: any) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
async function business(method: string, url: string, body: any, id: string) {
  // A PDF must read the saved document, never a collection snapshot that is
  // still catching up with an invoice edit or a change from another device.
  if (method === 'GET')
    return dispatch(method, url, body, stage(new URL(url, 'https://shop.invalid').pathname.endsWith('/print')), staff);
  if (!navigator.onLine) failure(503, 'Connect to the internet before saving. Nothing has been saved.');
  const uid = staff!.id,
    requestRef = doc(db, '_spark_requests', id),
    hash = await fingerprint([uid, method, url, body]);
  let committed: any = null,
    observedRevision: number | null = null;
  const attempt = () =>
    runTransaction(
      db,
      async (transaction) => {
        committed = null;
        // Every shop write increments this same revision. Queries below are strongly
        // consistent server reads; a competing commit forces the entire action to retry.
        const [meta, previous] = await Promise.all([transaction.get(metadata), transaction.get(requestRef)]);
        if (!meta.exists()) failure(503, 'Shop migration is not ready. Nothing has been saved.');
        observedRevision = meta.data().revision;
        if (previous.exists()) {
          const saved = previous.data();
          if (saved.fingerprint !== hash) failure(409, 'Request identifier was reused for another operation');
          return { status: saved.status, data: JSON.parse(saved.body), headers: {} };
        }
        const context = stage(true);
        context.sequences = clone(meta.data().sequences || {});
        const reply = await dispatch(method, url, body, context, staff);
        if (reply.status >= 400) return reply;
        let changes = 0;
        // Every changed record is listed in this request's audit entry. Firestore rules
        // refuse a shop write that the writer's own audit entry does not name.
        const paths: string[] = [],
          details: any[] = [];
        for (const [name, items] of Object.entries(context.store as Record<string, Record<string, any>>)) {
          for (const key of new Set([...Object.keys(items), ...Object.keys(context.before[name] || {})])) {
            if (JSON.stringify(items[key]) === JSON.stringify(context.before[name]?.[key])) continue;
            const old = context.before[name]?.[key],
              now = items[key];
            paths.push(name + '/' + key);
            details.push({
              path: name + '/' + key,
              op: now === undefined ? 'delete' : old === undefined ? 'create' : 'update',
              label: String((now || old)?.number || (now || old)?.name || '').slice(0, 80),
              fields:
                now && old
                  ? [...new Set([...Object.keys(now), ...Object.keys(old)])]
                      .filter((field) => JSON.stringify(now[field]) !== JSON.stringify(old[field]))
                      .slice(0, 30)
                  : [],
            });
            if (items[key] === undefined) transaction.delete(record(name, key));
            else {
              const value = clone(items[key]);
              if (name === 'invoices' || name === 'estimates') {
                value._number_key = String(value.number).toLowerCase();
                // Payments and content edits must not resurrect an old, higher counter.
                const previous = context.before[name]?.[key];
                if (!previous || String(previous.number) !== String(value.number)) {
                  const match = String(value.number).match(/^(.*)-(\d+)$/);
                  if (match && Number(match[2]) < 1000000) {
                    const index = name + ':' + match[1];
                    context.sequences[index] = Math.max(context.sequences[index] || 0, Number(match[2]));
                  }
                }
              }
              transaction.set(record(name, key), value);
            }
            changes++;
          }
        }
        if (changes > 450)
          failure(
            400,
            'This operation is too large for one transaction. Split it into smaller batches. Nothing has been saved.',
          );
        if (changes) {
          const next = meta.data().revision + 1,
            at = new Date().toISOString();
          transaction.update(metadata, {
            revision: next,
            updated_at: at,
            sequences: context.sequences,
            last_request: id,
          });
          transaction.set(requestRef, {
            staff_id: uid,
            fingerprint: hash,
            status: reply.status,
            body: JSON.stringify(reply.data),
            at,
          });
          transaction.set(doc(db, '_spark_audit', id), {
            staff_id: uid,
            staff_name: staff!.name,
            role: staff!.role,
            action: method + ' ' + url.split('?')[0],
            at,
            paths,
            details,
          });
          committed = { revision: next, at, sequences: context.sequences, collections: Object.keys(context.store) };
        }
        return reply;
      },
      { maxAttempts: 5 },
    );
  let result: any;
  for (let tries = 0; tries < 5; tries++) {
    try {
      result = await attempt();
      break;
    } catch (error: any) {
      if (error.code !== 'permission-denied' || tries === 4 || observedRevision === null) throw error;
      // Rules can reject an outdated revision before Firestore reports its
      // optimistic conflict. Retry only when another commit changed that revision.
      const latest = await getDocFromServer(metadata);
      if (latest.data()?.revision === observedRevision) throw error;
    }
  }
  if (committed) {
    for (const name of committed.collections) cache.delete(name);
    if ((revision || 0) <= committed.revision) {
      revision = committed.revision;
      sequences = committed.sequences;
      updatedAt = committed.at;
    }
    viewRevision++;
    liveError = '';
  }
  return result;
}
async function changeStaff(id: string, body: any) {
  const ref = doc(db, '_spark_staff', id),
    old = (await getDocFromServer(ref)).data() as Staff;
  if (!old || old.role === 'owner') failure(400, 'The primary owner cannot be changed here.');
  if (body.role && !['manager', 'cashier', 'technician'].includes(body.role)) failure(400, 'Invalid staff role');
  if (body.password) await sendPasswordResetEmail(auth, old.email);
  const next = {
    ...old,
    version: old.version + 1,
    ...(body.role ? { role: body.role } : {}),
    ...(typeof body.active === 'boolean' ? { active: body.active } : {}),
  };
  await setDoc(ref, next);
  return publicStaff(next);
}
async function addStaff(body: any) {
  if (!String(body.name || '').trim() || !['manager', 'cashier', 'technician'].includes(body.role))
    failure(400, 'Enter a name and valid staff role.');
  if (String(body.password || '').length < 10) failure(400, 'Use a password with at least 10 characters.');
  const secondary = initializeApp(config, 'staff-' + crypto.randomUUID()),
    other = getAuth(secondary);
  if (import.meta.env.DEV && import.meta.env.VITE_FIREBASE_EMULATORS === '1' && location.hostname === 'localhost')
    connectAuthEmulator(other, 'http://localhost:9098', { disableWarnings: true });
  try {
    await setPersistence(other, inMemoryPersistence);
    const created = await createUserWithEmailAndPassword(other, String(body.email).trim().toLowerCase(), body.password);
    const value: Staff = {
      id: created.user.uid,
      email: created.user.email!,
      name: String(body.name).trim(),
      role: body.role,
      active: true,
      version: 1,
    };
    try {
      await setDoc(doc(db, '_spark_staff', value.id), value);
    } catch (error) {
      await deleteUser(created.user).catch(() => {});
      throw error;
    }
    await signOut(other);
    return publicStaff(value);
  } finally {
    await deleteApp(secondary);
  }
}
async function fullStore() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const before = await getDocFromServer(metadata);
    const entries = await Promise.all(names.map(async (name) => [name, await fetchRows(name)] as const));
    const after = await getDocFromServer(metadata);
    if (before.data()?.revision === after.data()?.revision) return Object.fromEntries(entries);
  }
  failure(409, 'Shop records are changing. Try the snapshot again.');
}
async function backup(url: string) {
  const root = collection(db, '_spark_backups');
  if (url === '/sync/export') return JSON.stringify(await fullStore());
  if (url === '/sync/history') {
    const snapshot = await getDocsFromServer(root);
    return snapshot.docs
      .map((item) => ({ id: item.id, ...item.data() }))
      .sort((a: any, b: any) => b.created_at.localeCompare(a.created_at));
  }
  if (url === '/sync/snapshot') {
    const store = await fullStore(),
      text = JSON.stringify(store),
      chunks: string[] = [];
    for (let start = 0; start < text.length;) {
      let end = Math.min(start + 120000, text.length);
      if (end < text.length && /^[\uD800-\uDBFF]$/.test(text[end - 1])) end--;
      chunks.push(text.slice(start, end));
      start = end;
    }
    if (chunks.length > 450) failure(400, 'Snapshot is too large. Download the current records instead.');
    const id = crypto.randomUUID(),
      ref = doc(root, id),
      meta = {
        id,
        created_at: new Date().toISOString(),
        reason: 'Firebase shop snapshot',
        cloud_state: 'synced',
        counts: Object.fromEntries(Object.entries(store).map(([name, records]) => [name, Object.keys(records).length])),
        chunks: chunks.length,
      };
    const batch = writeBatch(db);
    batch.set(ref, meta);
    chunks.forEach((payload, index) => batch.set(doc(ref, 'chunks', String(index)), { index, payload }));
    await batch.commit();
    const older = (await getDocsFromServer(root)).docs
      .sort((a, b) => b.data().created_at.localeCompare(a.data().created_at))
      .slice(30);
    for (const item of older) {
      const parts = await getDocsFromServer(collection(item.ref, 'chunks'));
      const remove = writeBatch(db);
      parts.docs.forEach((part) => remove.delete(part.ref));
      remove.delete(item.ref);
      await remove.commit();
    }
    return meta;
  }
  const match = url.match(/^\/sync\/history\/([a-f0-9-]+)\/(download|preview)$/);
  if (!match) failure(404, 'Snapshot not found');
  const ref = doc(root, match[1]),
    meta = (await getDocFromServer(ref)).data();
  if (!meta) failure(404, 'Snapshot not found');
  const parts = (await getDocsFromServer(collection(ref, 'chunks'))).docs.sort(
    (a, b) => a.data().index - b.data().index,
  );
  const saved = JSON.parse(parts.map((part) => part.data().payload).join(''));
  if (match[2] === 'download') return JSON.stringify(saved);
  const current = await fullStore();
  return {
    ...meta,
    collections: names.map((name) => {
      const live = current[name] || {},
        snapshot = saved[name] || {};
      return {
        name,
        current: Object.keys(live).length,
        snapshot: Object.keys(snapshot).length,
        added: Object.keys(snapshot).filter((id) => !live[id]).length,
        removed: Object.keys(live).filter((id) => !snapshot[id]).length,
        changed: Object.keys(snapshot).filter(
          (id) => live[id] && JSON.stringify(live[id]) !== JSON.stringify(snapshot[id]),
        ).length,
      };
    }),
  };
}
async function handle(method: string, url: string, body: any, id: string) {
  await ready;
  const path = url.split('?')[0];
  if (path === '/access/config')
    return { status: 200, data: { required: true, hub: false, mode: 'firebase-free' }, headers: {} };
  if (path === '/access/login') {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('shopsuite-staff-version:')) localStorage.removeItem(key);
    forgetProfiles();
    const login = await signInWithEmailAndPassword(auth, body.email, body.password);
    localStorage.removeItem('shopsuite-staff-version:' + login.user.uid);
    const value = await profile();
    localStorage.setItem('shopsuite-staff-version:' + value.id, String(value.version));
    watch(value.id);
    return { status: 200, data: publicStaff(value), headers: {} };
  }
  if (!staff || staff.id !== auth.currentUser?.uid) await profile();
  if (!allowed(method, path)) failure(403, 'Your staff role does not have access to this action.');
  if (path === '/access/me') return { status: 200, data: publicStaff(staff!), headers: {} };
  if (path === '/access/logout') {
    (window as any).ShopSuiteAndroid?.stopSmsGateway?.();
    forgetProfiles();
    await signOut(auth);
    return { status: 200, data: { ok: true }, headers: {} };
  }
  if (path.startsWith('/sms/'))
    return {
      status: 200,
      data: await smsRequest(db, auth, staff!, method, path, body, id, config.apiKey),
      headers: {},
    };
  if (path.startsWith('/document-shares'))
    return { status: 200, data: await documentShareRequest(db, staff!, method, path, body), headers: {} };
  if (path.startsWith('/access/staff')) {
    const data =
      method === 'POST'
        ? await addStaff(body)
        : method === 'PUT'
          ? await changeStaff(path.split('/').pop()!, body)
          : (await getDocsFromServer(collection(db, '_spark_staff'))).docs.map((item) =>
              publicStaff({ ...item.data(), id: item.id } as Staff),
            );
    return { status: method === 'POST' ? 201 : 200, data, headers: {} };
  }
  if (path === '/sync/revision') {
    if (revision === null) {
      const snapshot = await getDocFromServer(metadata);
      revision = snapshot.data()?.revision ?? null;
      updatedAt = snapshot.data()?.updated_at ?? null;
    }
    if (!navigator.onLine || liveError || revision === null)
      failure(503, liveError || 'Connect to Firebase before saving.');
    return { status: 200, data: { revision: revision * 1000000 + viewRevision, updated_at: updatedAt }, headers: {} };
  }
  if (path === '/sync/status' || path === '/sync/now')
    return {
      status: 200,
      data: {
        enabled: true,
        state: navigator.onLine && !liveError ? 'synced' : 'error',
        lastSyncAt: updatedAt,
        lastError: liveError || (!navigator.onLine ? 'Internet connection unavailable' : null),
        mode: 'firebase-free',
      },
      headers: {},
    };
  if (path === '/audit') {
    const max = Math.min(
      2000,
      Math.max(1, Number(new URL(url, 'https://shop.invalid').searchParams.get('limit')) || 500),
    );
    const snapshot = await getDocsFromServer(query(collection(db, '_spark_audit'), orderBy('at', 'desc'), limit(max)));
    return { status: 200, data: snapshot.docs.map((item) => ({ ...item.data(), id: item.id })), headers: {} };
  }
  if (path.startsWith('/sync/'))
    return { status: path === '/sync/snapshot' ? 201 : 200, data: await backup(path), headers: {} };
  if (path === '/devices') {
    const code = btoa(JSON.stringify({ url: location.origin, mode: 'hosted', fingerprint: '' }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    if (!connectionQr)
      connectionQr = await QRCode.toDataURL('shopsuite://pair?code=' + code, { width: 320, margin: 2 });
    return {
      status: 200,
      data: { mode: 'hosted', addresses: [{ url: location.origin, code, qr: connectionQr }] },
      headers: {},
    };
  }
  return business(method, url, body, id);
}
let queue = Promise.resolve();
export function firebaseAdapter(request: InternalAxiosRequestConfig): Promise<AxiosResponse> {
  const work = async () => {
    const url = new URL(request.url || '/', 'https://shop.invalid');
    for (const [key, value] of Object.entries(request.params || {}))
      if (value !== undefined) url.searchParams.set(key, String(value));
    const body = typeof request.data === 'string' ? JSON.parse(request.data) : request.data || {};
    try {
      const reply = await handle(
        (request.method || 'GET').toUpperCase(),
        url.pathname + url.search,
        body,
        String(request.headers['X-Request-ID'] || crypto.randomUUID()),
      );
      if (reply.status >= 400) failure(reply.status, reply.data?.error || 'Shop operation failed');
      return {
        data:
          request.responseType === 'blob'
            ? new Blob([typeof reply.data === 'string' ? reply.data : JSON.stringify(reply.data)], {
                type: (reply.headers as Record<string, string>)['Content-Type'] || 'application/json',
              })
            : reply.data,
        status: reply.status,
        statusText: 'OK',
        headers: reply.headers,
        config: request,
      };
    } catch (error: any) {
      const code = error.code || '';
      const status =
        error.shopStatus ||
        (code.includes('invalid-credential') || code.includes('wrong-password')
          ? 401
          : code.includes('permission-denied')
            ? 403
            : code.startsWith('auth/')
              ? 400
              : 503);
      const message =
        code.includes('invalid-credential') || code.includes('wrong-password')
          ? 'Email or password is incorrect.'
          : code.includes('resource-exhausted')
            ? 'Firebase free daily quota reached. Try again after the quota resets.'
            : code === 'permission-denied' && String(request.url || '').includes('/sms/messages')
              ? 'SMS was rejected by Firebase permissions. Confirm the signed-in staff account is active and has owner, manager, or cashier role, and that the Android gateway is enabled.'
              : error.message || 'Firebase is unavailable. Nothing has been saved.';
      throw Object.assign(new Error(message), { config: request, response: { status, data: { error: message } } });
    }
  };
  const result = queue.then(work, work);
  queue = result.then(
    () => {},
    () => {},
  );
  return result;
}
