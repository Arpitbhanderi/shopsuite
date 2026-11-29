import { create } from 'zustand';
import type { Customer, EMI } from '../types/index';

interface UIStore {
  currentPage:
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
    | 'billing'
    | 'estimates'
    | 'inventory'
    | 'customers'
    | 'emis'
    | 'payments'
    | 'reports'
    | 'settings';
  setCurrentPage: (page: UIStore['currentPage']) => void;
}

interface DataStore {
  customers: Customer[];
  emis: EMI[];
  loading: boolean;
  setCustomers: (customers: Customer[]) => void;
  setEMIs: (emis: EMI[]) => void;
  setLoading: (loading: boolean) => void;
}

export const useUIStore = create<UIStore>((set) => ({
  currentPage: 'dashboard',
  setCurrentPage: (page) => set({ currentPage: page }),
}));

export const useDataStore = create<DataStore>((set) => ({
  customers: [],
  emis: [],
  loading: false,
  setCustomers: (customers) => set({ customers }),
  setEMIs: (emis) => set({ emis }),
  setLoading: (loading) => set({ loading }),
}));
