// Local file-based datastore that exposes the small subset of the Firestore
// API this app uses (collections, docs, where/orderBy/limit queries, batches).
// Data lives in a single JSON file on disk — no cloud account or internet needed.
import path from 'path';
import os from 'os';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, appendFileSync, statSync, openSync, readSync, closeSync } from 'fs';
import { randomUUID } from 'crypto';
import { AsyncLocalStorage } from 'async_hooks';

type DocData = Record<string, any>;
export type Store = Record<string, Record<string, DocData>>;
// A request stages its writes on a copy. With `base`, collections are copied only
// when the request first touches them, instead of cloning the whole shop per write.
export interface StoreContext { store: Store; dirty: boolean; base?: Store; cloned?: Set<string> }
export function stagedContext(): StoreContext {
  ensureInit();
  return { store: { ...store }, dirty: false, base: store, cloned: new Set() };
}
const contexts = new AsyncLocalStorage<StoreContext>();
export function withStore<T>(context: StoreContext, action: () => Promise<T>): Promise<T> { return contexts.run(context, action); }

let store: Store = {};
let dataFile = '';
let initialized = false;
let revision = Date.now();
export function getStoreRevision() { return revision; }

export function getDataDir(): string {
  if (process.env.EMI_DATA_DIR) return process.env.EMI_DATA_DIR;
  const appData = process.env.APPDATA || path.join(os.homedir(), '.config');
  return path.join(appData, 'EMI Manager');
}

export function initializeDb(): void {
  if (initialized) return;
  const dir = getDataDir();
  mkdirSync(dir, { recursive: true });
  dataFile = path.join(dir, 'emi-data.json');
  if (existsSync(dataFile)) {
    try {
      store = JSON.parse(readFileSync(dataFile, 'utf-8'));
    } catch (error) {
      // Corrupt file: keep it aside instead of overwriting the user's data
      const backup = dataFile.replace(/\.json$/, `.corrupt-${Date.now()}.json`);
      renameSync(dataFile, backup);
      console.error(`Data file was unreadable; moved to ${backup}`, error);
      store = {};
    }
  }
  initialized = true;
  // The audit trail used to live inside the shop file and grew with every save.
  if (store.audit_log && typeof store.audit_log === 'object') {
    const legacy = Object.values(store.audit_log).sort((a: any, b: any) => String(a.at).localeCompare(String(b.at)));
    appendFileSync(auditFile(), legacy.map((entry) => JSON.stringify(entry) + '\n').join(''));
    delete store.audit_log;
    save(false);
  }
  console.log(`✓ Local database ready: ${dataFile}`);
}

// ---- Audit trail: append-only, one JSON entry per line, kept beside the shop file ----
const auditFile = () => path.join(getDataDir(), 'audit-log.jsonl');
export function appendAudit(entry: DocData): void {
  try { appendFileSync(auditFile(), JSON.stringify(entry) + '\n'); } catch (error) { console.error('Audit log write failed:', error); }
}
/** Newest first. Reads the end of the file so a long history stays fast. */
export function readAudit(limit = 500): DocData[] {
  const file = auditFile();
  if (!existsSync(file)) return [];
  const size = statSync(file).size, length = Math.min(size, 4 * 1024 * 1024);
  const handle = openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(length);
    readSync(handle, buffer, 0, length, size - length);
    const lines = buffer.toString('utf-8').split('\n');
    if (length < size) lines.shift(); // first line may be cut in half
    const entries: DocData[] = [];
    for (let i = lines.length - 1; i >= 0 && entries.length < limit; i--) {
      if (!lines[i].trim()) continue;
      try { entries.push(JSON.parse(lines[i])); } catch { /* skip a damaged line */ }
    }
    return entries;
  } finally { closeSync(handle); }
}

function ensureInit() {
  if (!initialized) initializeDb();
}

// Hook for the cloud backup module: called after every successful save
let saveListener: (() => void) | null = null;
export function onSave(listener: () => void): void {
  saveListener = listener;
}

export function getStoreSnapshot(): Store {
  if (contexts.getStore()) return contexts.getStore()!.store;
  ensureInit();
  return store;
}

export function isStoreEmpty(): boolean {
  return Object.values(getStoreSnapshot()).every((c) => Object.keys(c).length === 0);
}

// Used by cloud restore; notify=false avoids echoing the restore back to the cloud
export function replaceStore(newStore: Store, notify = false): void {
  const context = contexts.getStore();
  if (context) { context.store = newStore; context.dirty = true; if (context.cloned) for (const name of Object.keys(newStore)) context.cloned.add(name); context.base = undefined; return; }
  ensureInit();
  const previous = store;
  store = newStore;
  try { save(notify); } catch(error) { store = previous; throw error; }
}

function save(notify = true): void {
  const context = contexts.getStore();
  if (context) { context.dirty = true; return; }
  const tmp = dataFile + '.tmp';
  // Compact JSON: an indented copy of a large shop is several times bigger and slower to write.
  writeFileSync(tmp, JSON.stringify(store), 'utf-8');
  renameSync(tmp, dataFile);
  revision++;
  if (notify && saveListener) {
    try { saveListener(); } catch { /* backup problems must never break a save */ }
  }
}

// Dates are stored as ISO strings so the file round-trips cleanly
function normalize(value: any): any {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    const out: DocData = {};
    for (const [k, v] of Object.entries(value)) out[k] = normalize(v);
    return out;
  }
  return value;
}

function coll(name: string): Record<string, DocData> {
  const context = contexts.getStore();
  if (context?.base && context.cloned && !context.cloned.has(name)) {
    // Reads also copy first, so objects a request mutates never leak into the live store.
    context.cloned.add(name);
    context.store[name] = structuredClone(context.base[name] || {});
  }
  const current = getStoreSnapshot();
  if (!current[name]) current[name] = {};
  return current[name];
}

function comparable(value: any): any {
  if (value instanceof Date) return value.toISOString();
  return value;
}

function matches(data: DocData, [field, op, expected]: [string, any, any]): boolean {
  const actual = comparable(data[field]);
  const exp = comparable(expected);
  switch (op) {
    case '==': return actual === exp;
    case '!=': return actual !== exp;
    case '<': return actual < exp;
    case '<=': return actual <= exp;
    case '>': return actual > exp;
    case '>=': return actual >= exp;
    case 'in': return Array.isArray(exp) && exp.includes(actual);
    default: throw new Error(`Unsupported query operator: ${op}`);
  }
}

class DocSnapshot {
  constructor(
    public readonly id: string,
    private readonly _data: DocData | undefined,
    public readonly ref: DocRef
  ) {}
  get exists(): boolean { return this._data !== undefined; }
  // Typed like Firestore: query results always have data; lone doc gets may not
  data(): any { return this._data; }
}

class DocRef {
  constructor(public readonly collectionName: string, public readonly id: string) {}

  async get(): Promise<DocSnapshot> {
    const data = coll(this.collectionName)[this.id];
    return new DocSnapshot(this.id, data, this);
  }

  async set(data: DocData): Promise<void> {
    coll(this.collectionName)[this.id] = normalize(data);
    save();
  }

  async update(data: DocData): Promise<void> {
    const existing = coll(this.collectionName)[this.id];
    if (!existing) throw new Error(`No document ${this.collectionName}/${this.id}`);
    coll(this.collectionName)[this.id] = { ...existing, ...normalize(data) };
    save();
  }

  async delete(): Promise<void> {
    delete coll(this.collectionName)[this.id];
    save();
  }
}

class QuerySnapshot {
  constructor(public readonly docs: DocSnapshot[]) {}
  get empty(): boolean { return this.docs.length === 0; }
  get size(): number { return this.docs.length; }
  forEach(fn: (doc: DocSnapshot) => void) { this.docs.forEach(fn); }
}

class Query {
  constructor(
    protected readonly collectionName: string,
    private readonly filters: Array<[string, any, any]> = [],
    private readonly order?: { field: string; dir: 'asc' | 'desc' },
    private readonly max?: number
  ) {}

  where(field: string, op: any, value: any): Query {
    return new Query(this.collectionName, [...this.filters, [field, op, value]], this.order, this.max);
  }

  orderBy(field: string, dir: 'asc' | 'desc' = 'asc'): Query {
    return new Query(this.collectionName, this.filters, { field, dir }, this.max);
  }

  limit(n: number): Query {
    return new Query(this.collectionName, this.filters, this.order, n);
  }

  async get(): Promise<QuerySnapshot> {
    let entries = Object.entries(coll(this.collectionName))
      .filter(([, data]) => this.filters.every((f) => matches(data, f)));

    if (this.order) {
      const { field, dir } = this.order;
      entries.sort(([, a], [, b]) => {
        const av = comparable(a[field]);
        const bv = comparable(b[field]);
        if (av === bv) return 0;
        if (av === undefined || av === null) return 1;
        if (bv === undefined || bv === null) return -1;
        const cmp = av < bv ? -1 : 1;
        return dir === 'desc' ? -cmp : cmp;
      });
    }

    if (this.max !== undefined) entries = entries.slice(0, this.max);

    return new QuerySnapshot(
      entries.map(([id, data]) => new DocSnapshot(id, data, new DocRef(this.collectionName, id)))
    );
  }
}

class CollectionRef extends Query {
  doc(id?: string): DocRef {
    return new DocRef(this.collectionName, id || randomUUID());
  }
}

class WriteBatch {
  private ops: Array<() => void> = [];

  set(ref: DocRef, data: DocData): WriteBatch {
    this.ops.push(() => { coll(ref.collectionName)[ref.id] = normalize(data); });
    return this;
  }

  update(ref: DocRef, data: DocData): WriteBatch {
    this.ops.push(() => {
      const existing = coll(ref.collectionName)[ref.id] || {};
      coll(ref.collectionName)[ref.id] = { ...existing, ...normalize(data) };
    });
    return this;
  }

  delete(ref: DocRef): WriteBatch {
    this.ops.push(() => { delete coll(ref.collectionName)[ref.id]; });
    return this;
  }

  async commit(): Promise<void> {
    this.ops.forEach((op) => op());
    this.ops = [];
    save();
  }
}

// ---- Public API (same shape the routes already use) ----

export const collections = {
  khataEntries: () => new CollectionRef('khata_entries'),
  customers: () => new CollectionRef('customers'),
  emis: () => new CollectionRef('emis'),
  payments: () => new CollectionRef('payments'),
  products: () => new CollectionRef('products'),
  reminders: () => new CollectionRef('reminders'),
  invoicePayments: () => new CollectionRef('invoice_payments'),
  purchases: () => new CollectionRef('purchases'),
  stockMovements: () => new CollectionRef('stock_movements'),
  invoices: () => new CollectionRef('invoices'),
  estimates: () => new CollectionRef('estimates'),
  salesReturns: () => new CollectionRef('sales_returns'),
  supplierPayments: () => new CollectionRef('supplier_payments'),
  supplierProfiles: () => new CollectionRef('supplier_profiles'),
  supplierVisits: () => new CollectionRef('supplier_visits'),
  supplierTasks: () => new CollectionRef('supplier_tasks'),
  supplierReturns: () => new CollectionRef('supplier_returns'),
  serialUnits: () => new CollectionRef('serial_units'),
  customerVisits: () => new CollectionRef('customer_visits'),
};

export function getBatch(): WriteBatch {
  return new WriteBatch();
}

export function toJsDate(value: any): Date {
  if (!value) return new Date(NaN);
  if (typeof value.toDate === 'function') return value.toDate();
  if (typeof value === 'object' && '_seconds' in value) return new Date(value._seconds * 1000);
  return new Date(value);
}

export async function getAllDocs<T>(collectionName: string): Promise<T[]> {
  const snapshot = await new CollectionRef(collectionName).get();
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as T));
}

export async function getDocById<T>(collectionName: string, docId: string): Promise<T | null> {
  const doc = await new DocRef(collectionName, docId).get();
  if (!doc.exists) return null;
  return { id: doc.id, ...doc.data() } as T;
}

export async function addDoc<T>(collectionName: string, data: T & { id?: string }): Promise<string> {
  const docId = data.id || randomUUID();
  await new DocRef(collectionName, docId).set(data as DocData);
  return docId;
}

export async function updateDoc<T>(
  collectionName: string,
  docId: string,
  data: Partial<T>
): Promise<void> {
  await new DocRef(collectionName, docId).update(data as DocData);
}

export async function deleteDoc(collectionName: string, docId: string): Promise<void> {
  await new DocRef(collectionName, docId).delete();
}

export async function queryDocs<T>(
  collectionName: string,
  conditions: Array<[string, any, any]>
): Promise<T[]> {
  let query: Query = new CollectionRef(collectionName);
  for (const [field, operator, value] of conditions) {
    query = query.where(field, operator, value);
  }
  const snapshot = await query.get();
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as T));
}
