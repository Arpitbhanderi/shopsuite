// Runs shop operations on the server the same way the web app does: the shared
// business engine works on a staged copy of the records it reads, and the
// changed records are written in one Firestore transaction together with the
// shop revision and an audit entry. Mirrors frontend/src/firebase/client.ts.
import { randomUUID } from 'node:crypto';
import type { Firestore, Transaction } from 'firebase-admin/firestore';
// @ts-ignore - generated ES module without bundled types for this path
import { dispatch } from '../../frontend/src/firebase/business-engine.js';

export const SHOP_COLLECTIONS = [
  'customers', 'emis', 'payments', 'products', 'reminders', 'invoices', 'estimates', 'invoice_payments', 'purchases',
  'stock_movements', 'repairs', 'shop_settings', 'sales_returns', 'expenses', 'cash_closings', 'supplier_payments',
  'supplier_profiles', 'supplier_visits', 'supplier_tasks', 'supplier_returns', 'khata_entries', 'serial_units', 'customer_visits',
];

export interface Actor { id: string; name: string; role: string }
export type Store = Record<string, Record<string, any>>;

/** One request's view of the shop: the engine plus direct access to staged records. */
export interface Shop {
  store: Store;
  request(method: string, url: string, body?: any): Promise<any>;
  query(name: string, field: string, value: any): Promise<any[]>;
  loadDoc(name: string, id: string): Promise<any>;
}

export class ShopError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const clone = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

/** Reads records through `read` and stages them for the business engine. */
export function createStage(read: {
  all(name: string): Promise<Record<string, any>>;
  where(name: string, field: string, value: any): Promise<Record<string, any>>;
  one(name: string, id: string): Promise<any>;
}, sequences: Record<string, number>) {
  const store: Store = {}, before: Store = {};
  const full = new Set<string>(), seen = new Set<string>();
  const check = (name: string) => { if (!SHOP_COLLECTIONS.includes(name)) throw new ShopError(400, 'Unknown shop collection'); };
  const put = (name: string, id: string, value: any) => {
    const key = name + '/' + id;
    if (seen.has(key)) return; // a change staged earlier in this request wins
    seen.add(key);
    store[name] ||= {}; before[name] ||= {};
    if (value !== undefined) { store[name][id] = clone(value); before[name][id] = clone(value); }
  };
  const stage: any = {
    store, before, sequences: clone(sequences),
    async load(name: string) {
      check(name);
      if (full.has(name)) return;
      full.add(name);
      for (const [id, value] of Object.entries(await read.all(name))) put(name, id, value);
      store[name] ||= {}; before[name] ||= {};
    },
    async loadWhere(name: string, field: string, value: any) {
      check(name);
      if (full.has(name)) return;
      for (const [id, data] of Object.entries(await read.where(name, field, value))) put(name, id, data);
      store[name] ||= {}; before[name] ||= {};
    },
    async loadDoc(name: string, id: string) {
      check(name);
      if (full.has(name) || seen.has(name + '/' + id)) return;
      put(name, id, await read.one(name, id));
    },
    async query(name: string, field: string, value: any) {
      check(name);
      return Object.entries(await read.where(name, field, value)).map(([id, data]) => ({ id, ...data }));
    },
  };
  return stage;
}

export function makeShop(stage: any, actor: Actor): Shop {
  return {
    store: stage.store,
    async request(method, url, body = {}) {
      const reply = await dispatch(method, url, body, stage, actor);
      if (reply.status >= 400) throw new ShopError(reply.status, reply.data?.error || 'Shop operation failed');
      return reply.data;
    },
    async query(name, field, value) {
      await stage.loadWhere(name, field, value);
      return Object.values(stage.store[name] || {}).filter((row: any) => row?.[field] === value);
    },
    async loadDoc(name, id) {
      await stage.loadDoc(name, id);
      return stage.store[name]?.[id];
    },
  };
}

/** The records a request changed, in the shape the audit log uses. */
export function diffStore(store: Store, before: Store) {
  const writes: Array<{ name: string; id: string; value: any }> = [], paths: string[] = [], details: any[] = [];
  for (const [name, items] of Object.entries(store)) {
    for (const id of new Set([...Object.keys(items), ...Object.keys(before[name] || {})])) {
      const now = items[id], old = before[name]?.[id];
      if (JSON.stringify(now) === JSON.stringify(old)) continue;
      writes.push({ name, id, value: now });
      paths.push(name + '/' + id);
      details.push({
        path: name + '/' + id,
        op: now === undefined ? 'delete' : old === undefined ? 'create' : 'update',
        label: String((now || old)?.number || (now || old)?.name || (now || old)?.customer_name || '').slice(0, 80),
        fields: now && old
          ? [...new Set([...Object.keys(now), ...Object.keys(old)])].filter((f) => JSON.stringify(now[f]) !== JSON.stringify(old[f])).slice(0, 30)
          : [],
      });
    }
  }
  return { writes, paths, details };
}

/**
 * Runs `work` on the live shop records inside one Firestore transaction and
 * commits its changes with a revision bump and an audit entry, as the web app does.
 */
export async function runShop<T>(db: Firestore, actor: Actor, action: string, work: (shop: Shop) => Promise<T>): Promise<T> {
  const metaRef = db.doc('_spark_shop/main');
  const col = (name: string) => db.collection(`_spark_shop/main/${name}`);
  const rows = (snap: FirebaseFirestore.QuerySnapshot) => Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
  return db.runTransaction(async (tx: Transaction) => {
    const meta = await tx.get(metaRef);
    if (!meta.exists) throw new ShopError(503, 'Shop records are not ready');
    const stage = createStage({
      all: async (name) => rows(await tx.get(col(name))),
      where: async (name, field, value) => rows(await tx.get(col(name).where(field, '==', value))),
      one: async (name, id) => (await tx.get(col(name).doc(id))).data(),
    }, meta.data()!.sequences || {});
    const result = await work(makeShop(stage, actor));
    const { writes, paths, details } = diffStore(stage.store, stage.before);
    if (writes.length > 450) throw new ShopError(400, 'This operation is too large for one transaction');
    if (writes.length) {
      for (const { name, id, value } of writes) {
        if (value === undefined) { tx.delete(col(name).doc(id)); continue; }
        const data = clone(value);
        if (name === 'invoices' || name === 'estimates') data._number_key = String(data.number).toLowerCase();
        tx.set(col(name).doc(id), data);
      }
      const id = randomUUID(), at = new Date().toISOString();
      tx.update(metaRef, { revision: meta.data()!.revision + 1, updated_at: at, sequences: stage.sequences, last_request: id });
      tx.set(db.doc(`_spark_audit/${id}`), { staff_id: actor.id, staff_name: actor.name, role: actor.role, action, at, paths, details });
    }
    return result;
  });
}
