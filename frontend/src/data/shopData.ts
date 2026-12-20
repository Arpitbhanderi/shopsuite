import { useEffect, useState, useSyncExternalStore } from 'react';
import api, { customerAPI, documentAPI, emiAPI, paymentAPI, shopAPI } from '../services/api';
import { useRefreshKey } from '../services/liveRefresh';
import type { Customer, EMI, Invoice, Payment, Product } from '../types/index';

// One shared copy of the shop's records for drawers and screens that need
// records from several modules. Each collection is loaded once, shared by every
// screen that asks for it, and reloaded when the shop revision changes (a save
// here or on another device). After a save, call reloadShopData() so every open
// screen shows the change at once.

export interface SerialUnit {
  id: string;
  serial: string;
  product_id: string;
  product_name?: string;
  status: 'in_stock' | 'sold';
  purchase_id?: string;
  purchase_reference?: string;
  supplier?: string;
  received_date?: string;
  invoice_id?: string;
  invoice_number?: string;
  customer_name?: string;
  sold_date?: string;
}
export interface Repair {
  id: string;
  number: string;
  customer_name: string;
  customer_id?: string;
  mobile?: string;
  device: string;
  serial_number?: string;
  issue: string;
  warranty?: boolean;
  estimate?: number;
  promised_date?: string;
  status: string;
  date: string;
  notes?: string;
}
export interface CustomerVisit {
  id: string;
  customer_id: string;
  customer_name: string;
  mobile?: string;
  address?: string;
  emi_id?: string;
  invoice_id?: string;
  purpose: string;
  created_at?: string;
  payment_ids?: string[];
  planned_date: string;
  status: 'Planned' | 'Done' | 'Cancelled';
  outcome?: string;
  amount_collected?: number;
  promise_date?: string;
  promise_amount?: number;
  notes?: string;
  assigned_to?: string;
  done_at?: string;
  done_by?: string;
  history?: any[];
}

export interface ShopData {
  customers: Customer[];
  invoices: Invoice[];
  emis: EMI[];
  payments: Payment[];
  products: Product[];
  serials: SerialUnit[];
  repairs: Repair[];
  suppliers: any[];
  visits: CustomerVisit[];
}
export type ShopCollection = keyof ShopData;

const loaders: Record<ShopCollection, () => Promise<any[]>> = {
  customers: async () => (await customerAPI.getAll()).data,
  invoices: async () => (await documentAPI.getInvoices()).data,
  emis: async () => (await emiAPI.getAll()).data,
  payments: async () => (await paymentAPI.getAll()).data,
  products: async () => (await documentAPI.getProducts()).data,
  serials: async () => (await api.get('/products/serials')).data,
  repairs: async () => (await shopAPI.repairs()).data,
  suppliers: async () => (await api.get('/suppliers')).data,
  visits: async () => (await api.get('/visits')).data,
};

interface Slot {
  data: any[];
  loaded: boolean;
  error: string;
  pending: Promise<void> | null;
  revision: number;
}
const slots = new Map<ShopCollection, Slot>();
const listeners = new Set<() => void>();
let version = 0;
const notify = () => {
  version++;
  listeners.forEach((l) => l());
};
const slot = (name: ShopCollection) => {
  if (!slots.has(name)) slots.set(name, { data: [], loaded: false, error: '', pending: null, revision: -1 });
  return slots.get(name)!;
};

function load(name: ShopCollection, revision: number, force = false) {
  const s = slot(name);
  if (s.pending) return s.pending;
  if (!force && s.loaded && s.revision === revision) return Promise.resolve();
  s.pending = loaders[name]()
    .then((data) => {
      s.data = Array.isArray(data) ? data : [];
      s.loaded = true;
      s.error = '';
      s.revision = revision;
    })
    .catch((error) => {
      s.error = error?.response?.data?.error || error?.message || 'Could not load records';
      s.loaded = true;
    })
    .finally(() => {
      s.pending = null;
      notify();
    });
  return s.pending;
}

let currentRevision = 0;
/** Reloads collections after a save so every open screen shows the change. With no names, everything loaded. */
export function reloadShopData(names?: ShopCollection[]) {
  const list = names || ([...slots.keys()] as ShopCollection[]);
  return Promise.all(list.map((n) => load(n, currentRevision, true)));
}

/** The named collections, loading them if needed and reloading when the shop changes. */
export function useShopData<K extends ShopCollection>(names: K[]) {
  const revision = useRefreshKey();
  currentRevision = revision;
  const key = names.join(',');
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );
  const [, force] = useState(0);
  useEffect(() => {
    let live = true;
    void Promise.all(names.map((n) => load(n, revision))).then(() => live && force((v) => v + 1));
    return () => {
      live = false;
    };
  }, [key, revision]);
  const data = Object.fromEntries(names.map((n) => [n, slot(n).data])) as Pick<ShopData, K>;
  return {
    ...data,
    loading: names.some((n) => !slot(n).loaded),
    error: names.map((n) => slot(n).error).find(Boolean) || '',
    reload: () => reloadShopData(names),
  };
}
