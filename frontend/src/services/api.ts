import axios from 'axios';
import type { Customer, EMI, Payment, Estimate, Invoice, Product } from '../types/index';

const API_BASE = '/api';

const api = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json',
  },
});
if (import.meta.env.VITE_FIREBASE_ONLY === '1')
  api.defaults.adapter = async (config) => (await import('../firebase/client')).firebaseAdapter(config);
api.interceptors.request.use((config) => {
  if (config.method && !['get', 'head', 'options'].includes(config.method.toLowerCase())) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    config.headers['X-Request-ID'] ||=
      `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401 && !error.config?.url?.includes('/access/login'))
      window.dispatchEvent(new Event('shopsuite-signed-out'));
    console.error('API Error:', error.response?.data || error.message);
    return Promise.reject(error);
  },
);

export const customerAPI = {
  getAll: () => api.get<Customer[]>('/customers'),
  getById: (id: string) => api.get<Customer>(`/customers/${id}`),
  create: (data: Partial<Customer>) => api.post<Customer>('/customers', data),
  update: (id: string, data: Partial<Customer>) => api.put<Customer>(`/customers/${id}`, data),
  delete: (id: string) => api.delete(`/customers/${id}`),
  importCSV: (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    return api.post('/customers/import', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
  },
};

export const emiAPI = {
  getAll: () => api.get<EMI[]>('/emis'),
  getById: (id: string) => api.get<EMI>(`/emis/${id}`),
  getByCustomer: (customerId: string) => api.get<EMI[]>(`/emis/customer/${customerId}`),
  create: (data: Partial<EMI>) => api.post<EMI>('/emis', data),
  update: (id: string, data: Partial<EMI>) => api.put<EMI>(`/emis/${id}`, data),
  delete: (id: string) => api.delete(`/emis/${id}`),
};

export const paymentAPI = {
  getAll: () => api.get<Payment[]>('/payments'),
  getByEMI: (emiId: string) => api.get<Payment[]>(`/payments/emi/${emiId}`),
  create: (data: Partial<Payment>) => api.post<Payment>('/payments', data),
  update: (id: string, data: Partial<Payment>) => api.put<Payment>(`/payments/${id}`, data),
  getDue: () => api.get('/payments/due'),
  getOverdue: () => api.get('/payments/overdue'),
};

export const reportAPI = {
  getCollectionSummary: () => api.get('/reports/collection-summary'),
  getDuePayments: () => api.get('/reports/due-payments'),
  getDefaulters: () => api.get('/reports/defaulters'),
  exportCSV: (type: string) => api.get(`/reports/export?type=${type}`, { responseType: 'blob' }),
};

export const documentAPI = {
  previewOneTime: (data: any) => api.post('/invoices/one-time-print', data),
  returnInvoice: (id: string, data: any) => api.post(`/invoices/${id}/return`, data),
  salesReturns: () => api.get('/sales-returns'),
  updateInvoice: (id: string, data: any) => api.put(`/invoices/${id}`, data),
  deleteInvoice: (id: string) => api.delete(`/invoices/${id}`),
  updateEstimate: (id: string, data: any) => api.put(`/estimates/${id}`, data),
  deleteEstimate: (id: string) => api.delete(`/estimates/${id}`),
  deleteProduct: (id: string) => api.delete(`/products/${id}`),
  updateProduct: (id: string, data: Partial<Product>) => api.put<Product>(`/products/${id}`, data),
  importProducts: () => api.post('/products/import-electricals-csv'),
  getInvoicePayments: (id: string) => api.get(`/invoices/${id}/payments`),
  payInvoice: (id: string, data: { amount: number; mode: string; payment_date: string; notes: string }) =>
    api.post(`/invoices/${id}/payments`, data),
  getInvoices: (includeDeleted = false) =>
    api.get<Invoice[]>('/invoices', { params: includeDeleted ? { include_deleted: '1' } : {} }),
  createInvoice: (data: Partial<Invoice>) => api.post<Invoice>('/invoices', data),
  printInvoice: (id: string) => api.get(`/invoices/${id}/print`, { responseType: 'blob' }),
  getEstimates: () => api.get<Estimate[]>('/estimates'),
  createEstimate: (data: Partial<Estimate>) => api.post<Estimate>('/estimates', data),
  convertEstimate: (id: string) => api.post<Invoice>(`/estimates/${id}/convert`),
  getProducts: () => api.get<Product[]>('/products'),
  createProduct: (data: Partial<Product>) => api.post<Product>('/products', data),
};

export const shopAPI = {
  settings: () => api.get('/shop/settings'),
  saveSettings: (data: any) => api.put('/shop/settings', data),
  nextNumber: (kind: string) => api.get(`/shop/next-number/${kind}`),
  overview: () => api.get('/shop/overview'),
  creditAccounts: () => api.get('/shop/credit-accounts'),
  purchases: () => api.get('/shop/purchases'),
  createPurchase: (data: any) => api.post('/shop/purchases', data),
  movements: () => api.get('/shop/stock-movements'),
  adjustStock: (data: any) => api.post('/shop/stock-adjustments', data),
  repairs: () => api.get('/shop/repairs'),
  createRepair: (data: any) => api.post('/shop/repairs', data),
  updateRepair: (id: string, data: any) => api.put(`/shop/repairs/${id}`, data),
};
export default api;
