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
  serial_number?: string;
  /** Serials sold on this line, one per unit, when the product tracks serials. */
  serials?: string[];
  model_number?: string;
  warranty_months?: number;
  hsn_code?: string;
  unit?: string;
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
  customer_mobile?: string;
  /** cash | credit | installment | bajaj */
  sale_type?: string;
  installment_plan_id?: string;
  down_payment?: number;
  payment_status?: 'paid' | 'partial' | 'pending';
  deleted_at?: string | null;
  returned_at?: string | null;
  returned_total?: number;
  finance_reference?: string;
  created_at?: any;
}

/** Aliases with clearer names; the stored records keep their original names. */
export type InstallmentPlan = EMI;
export type InstallmentEntry = Payment;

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
  notes?: string;
  created_by?: string;
  history?: InstallmentHistoryEntry[];
  razorpay?: RazorpayLink;
  collection_method?: string;
  created_at: any;
  updated_at?: any;
  payments?: Payment[];
}

/** A plan's Razorpay AutoPay subscription, kept up to date by the server. */
export interface RazorpayLink {
  subscription_id?: string;
  plan_id?: string;
  status?: string;
  total_count?: number;
  paid_count?: number;
  remaining_count?: number;
  charge_at?: number | null;
  current_end?: number | null;
  short_url?: string;
  first_installment?: number;
  mode?: 'test' | 'live';
  attention?: string;
  last_event?: string;
  last_event_at?: string;
  linked_by?: string;
  linked_at?: string;
  synced_at?: string;
  previous_subscription_id?: string;
  payment_method?: string;
}

/** One entry of the append-only history kept on an installment plan or payment. */
export interface InstallmentHistoryEntry {
  id: string;
  at: string;
  action: 'created' | 'paid' | 'undone' | 'edited' | 'status' | 'autopay' | 'late_fee' | 'link';
  by: string;
  by_id?: string;
  role?: string;
  amount?: number;
  mode?: string;
  reference?: string;
  received_at?: string;
  note?: string;
  before?: { received_at?: string; mode?: string; reference?: string };
  changes?: Array<{ field: string; before: any; after: any }>;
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
  invoice_id?: string;
  received_at?: string | null;
  received_by?: string;
  received_by_id?: string;
  recorded_at?: string;
  notes?: string;
  history?: InstallmentHistoryEntry[];
  /** A late fee kept apart from the installment amount and the invoice. */
  late_fee?: number;
  late_fee_status?: 'due' | 'paid' | 'waived' | '';
  late_fee_note?: string;
  late_fee_paid_at?: string;
  late_fee_mode?: string;
  late_fee_reference?: string;
  late_fee_received_by?: string;
  late_fee_waived_by?: string;
  /** Set while the late fee waits on the plan's next Razorpay AutoPay charge. */
  late_fee_autopay?: { addon_id: string; subscription_id: string; added_at: string; by: string } | null;
  /** The last Razorpay link shared for this installment. */
  pay_link?: PayLink;
  created_at?: any;
  updated_at?: any;
}

/** kind link: a Razorpay payment link; kind invoice: the pay link of a failed AutoPay charge. */
export interface PayLink {
  kind: 'link' | 'invoice';
  id: string;
  url: string;
  amount: number;
  late_fee?: number;
  installment?: boolean;
  status: string;
  created_at: string;
  by?: string;
  payment_id?: string;
  paid_at?: string;
  problem?: string;
}
