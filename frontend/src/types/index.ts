export interface Customer {
  id: string;
  name: string;
  address: string;
  mobile: string;
  email?: string;
  city?: string;
  pin_code?: string;
  gstin?: string;
  created_at: any;
}

export interface Product {
  id: string;
  name: string;
  price: number;
  category?: string;
  sku?: string;
  gst_rate?: number;
  cost_price?: number;
  brand?: string;
  unit?: string;
  model_number?: string;
  serial_number?: string;
  hsn_code?: string;
  description?: string;
  stock?: number;
}

export interface InvoiceLine {
  id?: string;
  product_id?: string;
  description: string;
  quantity: number;
  rate: number;
  discount: number;
  gst_rate: number;
  line_total: number;
}

export type DocumentStatus = 'pending' | 'accepted' | 'denied' | 'draft' | 'issued' | 'converted' | 'cancelled';

export interface Estimate {
  show_gst_details?: boolean;
  id: string;
  number: string;
  customer_id?: string;
  customer_name?: string;
  title: string;
  issue_date: string;
  discount?: number;
  valid_until?: string;
  status: DocumentStatus;
  subtotal: number;
  tax_total: number;
  total: number;
  notes?: string;
  lines: InvoiceLine[];
}

export interface Invoice {
  show_gst_details?: boolean;
  id: string;
  number: string;
  customer_id?: string;
  customer_name?: string;
  title?: string;
  issue_date: string;
  status: DocumentStatus;
  subtotal: number;
  discount: number;
  tax_total: number;
  total: number;
  paid_amount: number;
  remaining_amount: number;
  lines: InvoiceLine[];
  notes?: string;
  due_date?: string;
  terms?: string;
  salesperson?: string;
  emi_id?: string;
}

export type SubscriptionStatus = 'Ongoing' | 'Completed' | 'Defaulted';
export type PaymentStatus = 'Done' | 'Remaining';

export interface EMI {
  invoice_id?: string;
  id: string;
  customer_id: string;
  product_id?: string;
  product_name: string;
  customer_name: string;
  city?: string;
  product_price: number;
  file_charge: number;
  total: number;
  down_payment: number;
  amount: number;
  emi_amount: number;
  total_emis: number;
  emi_date?: number;
  emi_start_date: string;
  subscription_id?: string;
  plan_id?: string;
  subscription_status: SubscriptionStatus;
  created_at: any;
  updated_at?: any;
  payments?: Payment[];
}

export interface Payment {
  id: string;
  emi_id: string;
  payment_number: number;
  amount: number;
  payment_date: any;
  status: PaymentStatus;
  mode?: string;
  reference_id?: string;
  created_at?: any;
  updated_at?: any;
}
