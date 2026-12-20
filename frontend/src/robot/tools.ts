// The Counter Bot's hands. Every tool goes through the same `api` layer the
// screens use, so staff role limits, duplicate-request protection and the shop
// audit trail apply to the bot exactly as they do to a person tapping buttons.
// There are deliberately no delete, return, settings or staff tools.
// SMS goes only through the shop's own templates, never text the model wrote.
import api from '../services/api';
import { allocateCreditPayment } from '../../../backend/src/creditPayments';
import { useUIStore } from '../store/index';
import { smartRank } from '../services/smartSearch';
import type { ToolDeclaration } from './gemini';
import { prepareSms } from '../services/sendSms';
import { accountMessage, documentMessage, installmentMessage } from '../services/customerMessages';
import type { SmsDraft } from '../services/sms';

const MODES = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Mandate'];
const PAGES = [
  'dashboard',
  'billing',
  'estimates',
  'inventory',
  'credit',
  'customers',
  'emis',
  'payments',
  'purchases',
  'repairs',
  'reports',
  'emi-dashboard',
  'emi-reports',
  'emi-history',
  'cashbook',
  'reminders',
  'suppliers',
  'sms',
  'settings',
];

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const money = (value: unknown) => Math.round((Number(value) || 0) * 100) / 100;
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const rupees = (value: unknown) => '₹' + money(value).toLocaleString('en-IN');

/** Stored dates are YYYY-MM-DD, ISO timestamps or Firestore timestamps. */
function day(value: any): string {
  if (!value) return '';
  if (typeof value === 'string')
    return value.length <= 10 ? value : new Date(value).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const seconds = value.seconds ?? value._seconds;
  if (typeof seconds === 'number')
    return new Date(seconds * 1000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  return '';
}
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

const normalize = (value: unknown) =>
  String(value ?? '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
function search<T>(items: T[], query: string, text: (item: T) => string, limit = 6): T[] {
  const q = normalize(query),
    tokens = q.split(' ').filter(Boolean);
  if (!q) return [];
  const scored = items
    .map((item) => {
      const value = normalize(text(item));
      const score =
        value === q
          ? 100
          : value.startsWith(q)
            ? 80
            : value.includes(q)
              ? 60
              : tokens.every((t) => value.includes(t))
                ? 40
                : tokens.some((t) => t.length > 2 && value.includes(t))
                  ? 10
                  : 0;
      return { item, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  const strong = scored.filter((entry) => entry.score >= 40);
  // Speech often misspells names ("swtich"); fall back to typo-tolerant matching.
  if (!scored.length) return smartRank(items, query, text).slice(0, limit);
  return (strong.length ? strong : scored).slice(0, limit).map((entry) => entry.item);
}

function mode(value: unknown): string | null {
  const wanted = normalize(value || 'Cash');
  return (
    MODES.find((m) => normalize(m) === wanted) ||
    (wanted === 'bank'
      ? 'Bank transfer'
      : wanted === 'online' || wanted === 'gpay' || wanted === 'phonepe' || wanted === 'paytm'
        ? 'UPI'
        : null)
  );
}

const get = async (url: string, params?: Record<string, any>) => (await api.get(url, { params })).data;
const customerCard = (c: any) => ({
  id: c.id,
  name: c.name,
  city: c.city || c.address || '',
  mobile_ending: String(c.mobile || '').slice(-4),
});
const productCard = (p: any) => ({
  id: p.id,
  name: p.name,
  price: money(p.price),
  stock: Number(p.stock) || 0,
  unit: p.unit || 'Nos',
  brand: p.brand || '',
});
const liveProducts = async () => ((await get('/products')) as any[]).filter((p) => !p.deleted_at);

export class ToolError extends Error {}
const fail = (message: string): never => {
  throw new ToolError(message);
};

/** A prepared write: what will happen, how much money it moves, and how to do it. */
export interface Prepared {
  summary: string;
  amount: number;
  execute: () => Promise<any>;
}
export interface Tool {
  declaration: ToolDeclaration;
  read?: (args: any) => Promise<any>;
  prepare?: (args: any) => Promise<Prepared>;
}

const object = (properties: Record<string, any>, required: string[] = []) => ({ type: 'OBJECT', properties, required });
const text = (description: string) => ({ type: 'STRING', description });
const numeric = (description: string) => ({ type: 'NUMBER', description });
const choice = (description: string, values: string[]) => ({ type: 'STRING', description, enum: values });

const invoiceArgs = {
  invoice_id: text('id returned by create_sale'),
  invoice_number: text('Bill number as heard, full or last digits'),
  customer_id: text('id from find_customer, for their latest bill'),
};
const receiptArgs = {
  payment_id: text('Installment payment id from mark_installment_paid'),
  customer_id: text('id from find_customer, for their latest paid installment'),
};
const newestFirst = (list: any[], date: (item: any) => any) =>
  [...list].sort(
    (a, b) =>
      day(date(b)).localeCompare(day(date(a))) ||
      String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')),
  );

/** One bill by id, spoken number, customer (latest) or, with nothing given, today's latest. */
async function findInvoice(args: any): Promise<{ invoice: any } | { printed: false; note: string; matches: any[] }> {
  const invoices = ((await get('/invoices')) as any[]).filter((b) => !b.deleted_at);
  const newest = (list: any[]) => newestFirst(list, (b) => b.issue_date);
  let invoice: any;
  if (args.invoice_id) invoice = invoices.find((b) => b.id === args.invoice_id);
  else if (args.invoice_number) {
    const wanted = normalize(args.invoice_number).replace(/ /g, '');
    const digits = wanted.replace(/\D/g, '').replace(/^0+/, '');
    const matches = invoices.filter((b) => {
      const value = normalize(b.number).replace(/ /g, '');
      return value === wanted || (!!digits && value.replace(/\D/g, '').replace(/^0+/, '') === digits);
    });
    if (matches.length > 1)
      return {
        printed: false,
        note: 'More than one bill matches. Ask which one.',
        matches: matches
          .slice(0, 6)
          .map((b) => ({ number: b.number, customer: b.customer_name, date: day(b.issue_date) })),
      };
    invoice = matches[0];
  } else if (args.customer_id) invoice = newest(invoices.filter((b) => b.customer_id === args.customer_id))[0];
  else invoice = newest(invoices.filter((b) => day(b.issue_date) === today()))[0];
  return { invoice: invoice || fail('No matching bill found. Ask the user for the bill number or customer.') };
}

/** A paid installment by id, or the customer's most recently paid one. */
async function findPaidInstallment(args: any) {
  const [payments, emis] = (await Promise.all([get('/payments'), get('/emis')])) as any[][];
  let payment: any;
  if (args.payment_id) payment = payments.find((p) => p.id === args.payment_id);
  else if (args.customer_id) {
    const plans = new Set(emis.filter((e) => e.customer_id === args.customer_id).map((e) => e.id));
    payment = newestFirst(
      payments.filter((p) => plans.has(p.emi_id) && p.status === 'Done'),
      (p) => p.payment_date,
    )[0];
  }
  if (!payment) fail('No paid installment found. Use find_customer, or mark the installment paid first.');
  if (payment.status !== 'Done') fail('This installment is not marked paid yet, so there is no receipt.');
  const plan = emis.find((e) => e.id === payment.emi_id) || fail('Installment plan not found.');
  return { payment, plan, payments };
}

export const tools: Tool[] = [
  {
    declaration: {
      name: 'find_customer',
      description:
        'Find a customer by spoken name, city or last digits of mobile. Always call this to get a customer_id before any customer action.',
      parameters: object({ query: text('Name or part of it, as heard') }, ['query']),
    },
    async read({ query }) {
      const customers: any[] = await get('/customers');
      const matches = search(customers, String(query), (c) => `${c.name} ${c.city || ''} ${c.mobile || ''}`).map(
        customerCard,
      );
      if (matches.length) return { matches };
      // Names can be stored in Gujarati or English script, which text search cannot match.
      // Send only names in the other script, compactly, so a voice session stays small.
      const latin = /[a-z]/i.test(String(query));
      const otherScript = customers.filter((c) => /[a-z]/i.test(String(c.name || '')) !== latin);
      return {
        matches: [],
        note: 'No text match. If one of other_script_names is clearly the same name said differently, use its id; otherwise ask the user to spell it or say the city.',
        other_script_names: otherScript.slice(0, 120).map((c) => `${c.name}|${c.id}`),
      };
    },
  },
  {
    declaration: {
      name: 'customer_account',
      description: 'Khata (credit) balance, unpaid bills and installment plans of one customer.',
      parameters: object({ customer_id: text('id from find_customer') }, ['customer_id']),
    },
    async read({ customer_id }) {
      const [accounts, emis, payments] = (await Promise.all([
        get('/shop/credit-accounts'),
        get('/emis'),
        get('/payments'),
      ])) as any[][];
      const account = accounts.find((a) => a.id === customer_id) || fail('Customer not found.');
      const plans = emis
        .filter((e) => e.customer_id === customer_id)
        .map((e) => {
          const left = payments
            .filter((p) => p.emi_id === e.id && p.status === 'Remaining')
            .sort((a, b) => day(a.payment_date).localeCompare(day(b.payment_date)));
          return {
            product: e.product_name,
            status: e.subscription_status,
            installments_left: left.length,
            amount_left: money(left.reduce((n, p) => n + Number(p.amount), 0)),
            next_due: left[0]
              ? {
                  payment_id: left[0].id,
                  date: day(left[0].payment_date),
                  amount: money(left[0].amount),
                  number: left[0].payment_number,
                }
              : null,
          };
        });
      const open = account.invoices.filter((b: any) => Number(b.remaining_amount) > 0);
      return {
        name: account.name,
        khata_balance: money(account.balance),
        advance_credit: money(account.advance_credit),
        unpaid_bill_count: open.length,
        unpaid_bills: open
          .slice(0, 8)
          .map((b: any) => ({ number: b.number, date: day(b.issue_date), remaining: money(b.remaining_amount) })),
        installment_plans: plans,
      };
    },
  },
  {
    declaration: {
      name: 'find_product',
      description:
        'Find products by spoken name, brand or code. Returns price and stock. Call this to get a product_id.',
      parameters: object({ query: text('Product name as heard') }, ['query']),
    },
    async read({ query }) {
      const products = await liveProducts();
      const matches = search(
        products,
        String(query),
        (p) => `${p.name} ${p.brand || ''} ${p.category || ''} ${p.sku || ''} ${p.model_number || ''}`,
        8,
      ).map(productCard);
      if (matches.length) return { matches };
      return {
        matches: [],
        note: 'No text match. If one of all_products ("name|id") is clearly what the user means, use its id; otherwise ask.',
        all_products: products.slice(0, 150).map((p) => `${p.name}|${p.id}`),
      };
    },
  },
  {
    declaration: { name: 'low_stock', description: 'Products at or below their reorder level.' },
    async read() {
      const overview = await get('/shop/overview');
      const items = (overview.low_stock || [])
        .map((p: any) => ({ name: p.name, stock: Number(p.stock) || 0 }))
        .sort((a: any, b: any) => a.stock - b.stock);
      return { count: items.length, items: items.slice(0, 15) };
    },
  },
  {
    declaration: {
      name: 'shop_summary',
      description: "Today's sales and collection, total outstanding credit, overdue bills and open repairs.",
    },
    async read() {
      const o = await get('/shop/overview');
      return {
        date: today(),
        sales_today: money(o.sales_today),
        collected_today: money(o.collected_today),
        total_outstanding: money(o.outstanding),
        overdue_bill_count: (o.overdue || []).length,
        low_stock_count: (o.low_stock || []).length,
        open_repairs: o.repairs_open,
      };
    },
  },
  {
    declaration: {
      name: 'installments_due',
      description: 'Unpaid installments (EMI) by due date.',
      parameters: object({ range: choice('Which installments', ['today', 'overdue', 'next_7_days']) }, ['range']),
    },
    async read({ range }) {
      const [payments, emis] = (await Promise.all([get('/payments'), get('/emis')])) as any[][];
      const now = today();
      const rows = payments
        .filter((p) => p.status === 'Remaining')
        .map((p) => ({ p, due: day(p.payment_date), plan: emis.find((e) => e.id === p.emi_id) }))
        .filter(
          (row) =>
            row.plan &&
            row.due &&
            (range === 'today'
              ? row.due === now
              : range === 'overdue'
                ? row.due < now
                : row.due >= now && daysBetween(now, row.due) <= 7),
        )
        .sort((a, b) => a.due.localeCompare(b.due));
      return {
        count: rows.length,
        total_amount: money(rows.reduce((n, row) => n + Number(row.p.amount), 0)),
        installments: rows.slice(0, 15).map((row) => ({
          payment_id: row.p.id,
          customer: row.plan.customer_name,
          product: row.plan.product_name,
          amount: money(row.p.amount),
          due_date: row.due,
          days_overdue: Math.max(0, daysBetween(row.due, now)),
        })),
      };
    },
  },
  {
    declaration: {
      name: 'cash_summary',
      description: 'Cashbook for a day: money received and paid out by mode (Cash, UPI, ...).',
      parameters: object({ date: text('YYYY-MM-DD, default today') }),
    },
    async read({ date }) {
      const data = await get('/business/reconciliation', { date: date || today() });
      return {
        date: data.date,
        by_mode: data.summary
          .filter((s: any) => s.incoming || s.outgoing)
          .map((s: any) => ({ mode: s.mode, received: s.incoming, paid_out: s.outgoing })),
        total_received: money(data.summary.reduce((n: number, s: any) => n + s.incoming, 0)),
        total_paid_out: money(data.summary.reduce((n: number, s: any) => n + s.outgoing, 0)),
      };
    },
  },
  {
    declaration: {
      name: 'open_page',
      description: 'Show a screen of the shop app to the user.',
      parameters: object({ page: choice('Screen to open', PAGES) }, ['page']),
    },
    async read({ page }) {
      if (!PAGES.includes(page)) fail('Unknown page.');
      useUIStore.getState().setCurrentPage(page);
      return { opened: page };
    },
  },
  {
    declaration: {
      name: 'print_invoice',
      description:
        'Print a sale invoice (bill) on the shop printer. Give invoice_id from create_sale, or the spoken bill number, or a customer_id for their latest bill. With nothing given it prints the latest bill of today.',
      parameters: object(invoiceArgs),
    },
    async read(args) {
      const found = await findInvoice(args);
      if (!('invoice' in found)) return found;
      const invoice = found.invoice;
      useUIStore.getState().setBotPrint({ kind: 'invoices', id: invoice.id, number: invoice.number });
      return {
        print_dialog_opened: true,
        invoice_number: invoice.number,
        customer: invoice.customer_name || 'Walk-in',
        total: money(invoice.total),
        date: day(invoice.issue_date),
      };
    },
  },
  {
    declaration: {
      name: 'print_emi_receipt',
      description:
        'Print the receipt of a paid installment (EMI). Give payment_id from mark_installment_paid, or customer_id for their latest paid installment.',
      parameters: object(receiptArgs),
    },
    async read(args) {
      const { payment, plan } = await findPaidInstallment(args);
      const number = `EMI-${payment.payment_number}-receipt`;
      useUIStore.getState().setBotPrint({ kind: 'payments', id: payment.id, number });
      return {
        print_dialog_opened: true,
        customer: plan.customer_name,
        product: plan.product_name,
        installment: payment.payment_number,
        amount: money(payment.amount),
      };
    },
  },
  {
    declaration: {
      name: 'send_sms',
      description:
        'Send a confirmation SMS to a customer, only when the user asks for it. emi_receipt = installment received (payment_id or customer_id). invoice = bill details (invoice_id, invoice_number or customer_id). khata_balance = their current khata balance, e.g. after a khata payment (customer_id).',
      parameters: object(
        {
          message: choice('Which message', ['emi_receipt', 'invoice', 'khata_balance']),
          ...receiptArgs,
          invoice_id: invoiceArgs.invoice_id,
          invoice_number: invoiceArgs.invoice_number,
        },
        ['message'],
      ),
    },
    async prepare(args) {
      const customers: any[] = await get('/customers');
      let draft: SmsDraft, about: string;
      if (args.message === 'emi_receipt') {
        const { payment, plan, payments } = await findPaidInstallment(args);
        const customer = customers.find((c) => c.id === plan.customer_id);
        draft = installmentMessage(plan, payments, payment, customer);
        about = `EMI ${payment.payment_number} receipt (${rupees(payment.amount)})`;
      } else if (args.message === 'invoice') {
        const found = await findInvoice(args);
        if (!('invoice' in found)) return fail('More than one bill matches. Ask the user which bill number.');
        draft = documentMessage(found.invoice, customers);
        about = `bill ${found.invoice.number} (${rupees(found.invoice.total)})`;
      } else if (args.message === 'khata_balance') {
        const accounts: any[] = await get('/shop/credit-accounts');
        const account =
          accounts.find((a) => a.id === args.customer_id) || fail('Use find_customer to get customer_id.');
        const customer = customers.find((c) => c.id === account.id);
        draft = accountMessage({ ...account, mobile: account.mobile || customer?.mobile });
        about = `khata balance ${rupees(account.balance)}`;
      } else return fail('message must be emi_receipt, invoice or khata_balance.');
      let ready: SmsDraft;
      try {
        ready = await prepareSms(draft);
      } catch (error) {
        return fail(errorMessage(error));
      }
      const ending = String(ready.phone || '').slice(-4);
      return {
        amount: 0,
        summary: `SMS to ${ready.customer_name || 'customer'} (mobile ending ${ending}): ${about}`,
        async execute() {
          await api.post('/sms/messages', ready);
          window.dispatchEvent(new Event('shopsuite-sms-updated'));
          return { sms_queued: true, to: ready.customer_name, mobile_ending: ending };
        },
      };
    },
  },
  {
    declaration: {
      name: 'receive_khata_payment',
      description:
        'Record money received from a customer against their khata (credit) balance. Pays the oldest unpaid bills first.',
      parameters: object(
        {
          customer_id: text('id from find_customer'),
          amount: numeric('Rupees received'),
          mode: choice('Payment mode', MODES),
        },
        ['customer_id', 'amount'],
      ),
    },
    async prepare(args) {
      const amount = money(args.amount),
        paymentMode = mode(args.mode) || fail('Payment mode must be Cash, UPI, Card, Bank transfer or Mandate.');
      if (!(amount > 0)) fail('Amount must be more than zero.');
      const accounts: any[] = await get('/shop/credit-accounts');
      const account =
        accounts.find((a) => a.id === args.customer_id) || fail('Customer not found. Use find_customer first.');
      const balance = money(account.balance);
      if (balance <= 0) fail(`${account.name} has no khata balance to pay.`);
      if (amount > balance)
        fail(`${account.name}'s khata balance is only ${rupees(balance)}. The payment cannot be more than that.`);
      const allocations = allocateCreditPayment(account.invoices, amount, 'oldest');
      return {
        amount,
        summary: `Receive ${rupees(amount)} by ${paymentMode} from ${account.name} (khata balance ${rupees(balance)} → ${rupees(balance - amount)})`,
        async execute() {
          const result = (
            await api.post(`/invoices/customer/${account.id}/payment`, {
              amount,
              mode: paymentMode,
              payment_date: today(),
              notes: 'Counter Bot',
              order: 'oldest',
              request_id: crypto.randomUUID(),
              allocations,
            })
          ).data;
          return {
            saved: true,
            customer: account.name,
            amount,
            mode: paymentMode,
            bills_paid: result.allocations.length,
            balance_after: money(result.balance_after),
          };
        },
      };
    },
  },
  {
    declaration: {
      name: 'create_sale',
      description:
        "Create a sale invoice and reduce stock. Cash sale = paid now. Credit sale = goes on a named customer's khata.",
      parameters: object(
        {
          sale_type: choice('cash or credit', ['cash', 'credit']),
          customer_id: text('id from find_customer. Required for credit, optional for cash.'),
          items: {
            type: 'ARRAY',
            description: 'Products sold',
            items: object(
              {
                product_id: text('id from find_product'),
                quantity: numeric('How many'),
                rate: numeric('Price each if the user said a different price; omit to use the catalogue price'),
              },
              ['product_id', 'quantity'],
            ),
          },
          amount_received: numeric(
            'Money received now. Omit for full payment on cash sale and nothing on credit sale.',
          ),
          payment_mode: choice('How it was paid', MODES),
        },
        ['sale_type', 'items'],
      ),
    },
    async prepare(args) {
      const credit = args.sale_type === 'credit';
      if (!Array.isArray(args.items) || !args.items.length) fail('Say which products were sold.');
      const [products, customers] = (await Promise.all([
        liveProducts(),
        args.customer_id ? get('/customers') : Promise.resolve([]),
      ])) as any[][];
      const customer = args.customer_id
        ? customers.find((c) => c.id === args.customer_id) || fail('Customer not found. Use find_customer first.')
        : null;
      if (credit && !customer) fail('A credit sale needs a customer. Ask who the customer is.');
      const wanted = new Map<string, number>();
      const lines = args.items.map((item: any) => {
        const product =
          products.find((p) => p.id === item.product_id) || fail('A product was not found. Use find_product first.');
        const quantity = Number(item.quantity),
          rate = item.rate === undefined || item.rate === null ? money(product.price) : money(item.rate);
        if (!(quantity > 0) || !(rate >= 0)) fail(`Quantity and price for ${product.name} are not valid.`);
        wanted.set(product.id, (wanted.get(product.id) || 0) + quantity);
        if ((Number(product.stock) || 0) < wanted.get(product.id)!)
          fail(`Not enough stock for ${product.name}: only ${Number(product.stock) || 0} left.`);
        return {
          product_id: product.id,
          description: product.name,
          quantity,
          rate,
          discount: 0,
          gst_rate: Number(product.gst_rate || 0),
        };
      });
      // Same rounding as the invoice engine, so a full cash payment equals the bill total exactly.
      let taxable = 0,
        tax = 0;
      for (const line of lines) {
        // Catalogue prices include GST: the line total is the price, GST is the remainder.
        const lineTotal = round(line.quantity * line.rate);
        const base = round(lineTotal / (1 + line.gst_rate / 100));
        taxable += base;
        tax += round(lineTotal - base);
      }
      const total = round(taxable + tax);
      const received =
        args.amount_received === undefined || args.amount_received === null
          ? credit
            ? 0
            : total
          : money(args.amount_received);
      if (received < 0 || received > total)
        fail(`Amount received must be between 0 and the bill total ${rupees(total)}.`);
      if (!credit && received < total && !customer)
        fail(
          'A part-paid sale needs a customer so the balance can go on their khata. Ask who the customer is and make it a credit sale.',
        );
      const paymentMode =
        mode(args.payment_mode) || fail('Payment mode must be Cash, UPI, Card, Bank transfer or Mandate.');
      const list = lines.map((l: any) => `${l.quantity} × ${l.description} @ ${rupees(l.rate)}`).join(', ');
      return {
        amount: total,
        summary: `${credit ? 'Credit' : 'Cash'} sale${customer ? ' to ' + customer.name : ''}: ${list}. Total ${rupees(total)}, received ${rupees(received)}${received ? ' by ' + paymentMode : ''}`,
        async execute() {
          const invoice = (
            await api.post('/invoices', {
              sale_type: credit || received < total ? 'credit' : 'cash',
              customer_id: customer?.id,
              customer_name: customer?.name || '',
              lines,
              issue_date: today(),
              initial_payment: received,
              payment_mode: paymentMode,
              notes: 'Created by Counter Bot',
            })
          ).data;
          return {
            saved: true,
            invoice_id: invoice.id,
            invoice_number: invoice.number,
            customer: invoice.customer_name || 'Walk-in',
            total: money(invoice.total),
            received: money(invoice.paid_amount),
            remaining: money(invoice.remaining_amount),
          };
        },
      };
    },
  },
  {
    declaration: {
      name: 'mark_installment_paid',
      description:
        "Mark an installment (EMI) as received. Easiest: give customer_id from find_customer and it marks that customer's next due installment. Or give payment_id from installments_due / customer_account.",
      parameters: object({
        customer_id: text('id from find_customer: marks their next due installment'),
        product: text('Only if the customer has more than one plan: the product of the plan being paid'),
        payment_id: text('Exact installment payment id, if known'),
        mode: choice('Payment mode', ['Cash', 'UPI', 'Mandate']),
      }),
    },
    async prepare(args) {
      const paymentMode = mode(args.mode) || fail('Payment mode must be Cash, UPI or Mandate.');
      const [payments, emis] = (await Promise.all([get('/payments'), get('/emis')])) as any[][];
      let payment: any;
      if (args.payment_id) payment = payments.find((p) => p.id === args.payment_id) || fail('Installment not found.');
      else if (args.customer_id) {
        let plans = emis.filter(
          (e) =>
            e.customer_id === args.customer_id && payments.some((p) => p.emi_id === e.id && p.status === 'Remaining'),
        );
        if (!plans.length) fail('This customer has no installment due.');
        if (plans.length > 1 && args.product) {
          const narrowed = search(plans, String(args.product), (e) => String(e.product_name || ''));
          if (narrowed.length) plans = narrowed;
        }
        if (plans.length > 1)
          fail(
            `This customer has ${plans.length} installment plans: ${plans.map((e) => e.product_name).join(', ')}. Ask which product the payment is for, then call again with product.`,
          );
        payment = payments
          .filter((p) => p.emi_id === plans[0].id && p.status === 'Remaining')
          .sort(
            (a, b) => day(a.payment_date).localeCompare(day(b.payment_date)) || a.payment_number - b.payment_number,
          )[0];
      } else fail('Say whose installment it is: call find_customer first and pass customer_id.');
      if (payment.status !== 'Remaining') fail('This installment is already marked paid.');
      const plan = emis.find((e) => e.id === payment.emi_id);
      const who = plan ? `${plan.customer_name}, ${plan.product_name}` : 'installment plan';
      return {
        amount: money(payment.amount),
        summary: `Mark installment ${payment.payment_number} of ${who} as paid: ${rupees(payment.amount)} by ${paymentMode} (due ${day(payment.payment_date)})`,
        async execute() {
          await api.put(`/payments/${payment.id}`, {
            status: 'Done',
            payment_date: payment.payment_date,
            mode: paymentMode,
          });
          return {
            saved: true,
            payment_id: payment.id,
            customer: plan?.customer_name,
            installment: payment.payment_number,
            amount: money(payment.amount),
            mode: paymentMode,
          };
        },
      };
    },
  },
  {
    declaration: {
      name: 'add_customer',
      description: 'Add a new customer. Check with find_customer first that they do not already exist.',
      parameters: object(
        {
          name: text('Full name'),
          mobile: text('10 digit mobile number, if given'),
          city: text('City or village, if given'),
        },
        ['name'],
      ),
    },
    async prepare(args) {
      const name = String(args.name || '').trim(),
        mobile = String(args.mobile || '')
          .replace(/\D/g, '')
          .slice(-10),
        city = String(args.city || '').trim();
      if (name.length < 2) fail('Customer name is required.');
      if (args.mobile && mobile.length !== 10)
        fail('The mobile number must have 10 digits. Ask the user to repeat it.');
      return {
        amount: 0,
        summary: `Add customer ${name}${city ? ' from ' + city : ''}${mobile ? ', mobile ending ' + mobile.slice(-4) : ''}`,
        async execute() {
          const customer = (await api.post('/customers', { name, mobile, city, address: '' })).data;
          return { saved: true, customer_id: customer.id, name: customer.name };
        },
      };
    },
  },
  {
    declaration: {
      name: 'adjust_stock',
      description:
        'Correct the stock count of a product (damage, counting mistake, found stock). Not for sales or supplier purchases.',
      parameters: object(
        {
          product_id: text('id from find_product'),
          quantity_change: numeric('Positive to add, negative to remove'),
          reason: text('Why the stock is changing'),
        },
        ['product_id', 'quantity_change', 'reason'],
      ),
    },
    async prepare(args) {
      const product =
        (await liveProducts()).find((p) => p.id === args.product_id) ||
        fail('Product not found. Use find_product first.');
      const change = Number(args.quantity_change),
        reason = String(args.reason || '').trim(),
        stock = Number(product.stock) || 0;
      if (!Number.isFinite(change) || !change) fail('Say how many to add or remove.');
      if (!reason) fail('A reason is needed for a stock correction. Ask the user why.');
      if (stock + change < 0) fail(`${product.name} has only ${stock} in stock.`);
      return {
        amount: Math.abs(change) * money(product.price),
        summary: `Change stock of ${product.name} by ${change > 0 ? '+' : ''}${change} (${stock} → ${stock + change}). Reason: ${reason}`,
        async execute() {
          const result = (
            await api.post('/shop/stock-adjustments', {
              product_id: product.id,
              quantity: change,
              reason,
              reference: 'Counter Bot',
            })
          ).data;
          return { saved: true, product: product.name, stock_now: result.stock };
        },
      };
    },
  },
  {
    declaration: {
      name: 'add_expense',
      description: 'Record a shop expense paid today (tea, transport, electricity bill, salary...).',
      parameters: object(
        {
          description: text('What it was for'),
          amount: numeric('Rupees'),
          mode: choice('Payment mode', MODES),
          category: text('Optional category'),
        },
        ['description', 'amount'],
      ),
    },
    async prepare(args) {
      const amount = money(args.amount),
        description = String(args.description || '').trim(),
        paymentMode = mode(args.mode) || fail('Payment mode must be Cash, UPI, Card, Bank transfer or Mandate.');
      if (!(amount > 0) || !description) fail('An expense needs a description and an amount.');
      return {
        amount,
        summary: `Record expense: ${description}, ${rupees(amount)} by ${paymentMode}`,
        async execute() {
          await api.post('/business/expenses', {
            description,
            amount,
            mode: paymentMode,
            date: today(),
            category: String(args.category || 'Other'),
          });
          return { saved: true, description, amount, mode: paymentMode };
        },
      };
    },
  },
];

export const toolByName = new Map(tools.map((tool) => [tool.declaration.name, tool]));
export const errorMessage = (error: any): string =>
  error?.response?.data?.error || error?.message || 'The action failed.';
