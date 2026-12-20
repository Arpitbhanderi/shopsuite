import { create } from 'zustand';
import type { Customer, EMI } from '../types/index';

/** A record that opens in the side drawer from anywhere in the app. */
export type EntityKind = 'customer' | 'invoice' | 'plan' | 'serial' | 'product';
export interface OpenEntity {
  kind: EntityKind;
  id: string;
}

interface UIStore {
  currentPage:
    | 'collections'
    | 'visits'
    | 'activity'
    | 'warranty'
    | 'pdf-links'
    | 'sms'
    | 'cashbook'
    | 'suppliers'
    | 'reminders'
    | 'backups'
    | 'dashboard'
    | 'credit'
    | 'purchases'
    | 'repairs'
    | 'emi-reports'
    | 'emi-dashboard'
    | 'emi-history'
    | 'billing'
    | 'estimates'
    | 'inventory'
    | 'customers'
    | 'emis'
    | 'payments'
    | 'reports'
    | 'insights'
    | 'emi-insights'
    | 'settings';
  /** Opens a page; params are page options kept in the address (for example a tab). */
  setCurrentPage: (page: UIStore['currentPage'], params?: Record<string, string>) => void;
  pageParams: Record<string, string>;
  /** The record shown in the side drawer, if any. */
  entity: OpenEntity | null;
  openEntity: (kind: EntityKind, id: string) => void;
  closeEntity: () => void;
  /** A bill or EMI receipt the Counter Bot asked to print; App-level CounterBot renders the print dialog for it. */
  botPrint: { kind: 'invoices' | 'payments'; id: string; number: string } | null;
  setBotPrint: (job: UIStore['botPrint']) => void;
}

interface DataStore {
  customers: Customer[];
  emis: EMI[];
  loading: boolean;
  setCustomers: (customers: Customer[]) => void;
  setEMIs: (emis: EMI[]) => void;
  setLoading: (loading: boolean) => void;
}

export type PageId = UIStore['currentPage'];

export const useUIStore = create<UIStore>((set) => ({
  currentPage: 'dashboard',
  setCurrentPage: (page, params = {}) => set({ currentPage: page, pageParams: params, entity: null }),
  pageParams: {},
  entity: null,
  openEntity: (kind, id) => (id ? set({ entity: { kind, id } }) : undefined),
  closeEntity: () => set({ entity: null }),
  botPrint: null,
  setBotPrint: (job) => set({ botPrint: job }),
}));

export const useDataStore = create<DataStore>((set) => ({
  customers: [],
  emis: [],
  loading: false,
  setCustomers: (customers) => set({ customers }),
  setEMIs: (emis) => set({ emis }),
  setLoading: (loading) => set({ loading }),
}));
