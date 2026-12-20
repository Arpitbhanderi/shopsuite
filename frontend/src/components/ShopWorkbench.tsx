import { formatDate } from '../utils';
import SerialPicker from './SerialPicker';
import KhataAccount from './KhataAccount';
import KhataImport from './KhataImport';
import AccountPayment from './AccountPayment';
import BulkSms from './BulkSms';
import SegmentFilters from './SegmentFilters';
import {
  emptySegment,
  matchesSegment,
  lastPurchase,
  overdueBalance,
  sortAccounts,
  segmentProblem,
} from '../services/customerSegments';
import { saveDownload } from '../services/download';
import ActionMenu from './ActionMenu';
import SendSmsOption from './SendSmsOption';
import { sendDocumentSms } from '../services/sendSms';
import { CustomerMessageActions } from './CustomerMessageActions';
import { documentMessage, accountMessage, paymentMessage } from '../services/customerMessages';
import NumberInput from './NumberInput';
import { newInstallmentDefaults } from '../services/installments';
import InvoiceInstallmentPopup from './InvoiceInstallmentPopup';
import { useUIStore } from '../store/index';
import { EntityLink, toast } from '../ui';
import { useAccess } from '../services/access';
import ReturnExchange from './ReturnExchange';
import BarcodeScanner from './BarcodeScanner';
import { documentTotals } from '../services/tax';
import CustomerSelector from './CustomerSelector';
import ReorderList from './ReorderList';
import { useFirstLoad, useRefreshKey } from '../services/liveRefresh';
import { smartFilter, smartRank } from '../services/smartSearch';
import { AddCustomerDialog, DeleteRecordDialog, ReceivePaymentDialog, emptyCustomer } from './ShopWorkbenchDialogs';
import SearchSelect from './SearchSelect';
import { categoryName, categoryKey, productCategories, productBrands } from '../services/categories';
import { useEffect, useState } from 'react';
import { Plus, Search, FileText, Pencil, Trash2, Wallet, Printer } from 'lucide-react';
import { customerAPI, documentAPI, shopAPI } from '../services/api';
import { DocumentEditorPage, Empty, Field, Modal, Preview, Stat, errorText, money, today } from './ShopUI';
import { Notice } from './ShopUI';
import RazorpayCheckout from '../features/billing/RazorpayCheckout';
import InstallmentBrief from '../features/billing/InstallmentBrief';
import { useShopData } from '../data/shopData';
import { razorpayStatus } from '../services/razorpay';
const quotationStatus = (status?: string) =>
  ['accepted', 'denied', 'converted'].includes(status || '') ? status! : 'pending';
const quotationLabels: Record<string, string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  denied: 'Denied',
  converted: 'Invoiced',
};
type Mode = 'billing' | 'estimates' | 'inventory' | 'credit';
type Line = {
  product_id?: string;
  description: string;
  details?: string;
  product_number?: string;
  model_number?: string;
  serial_number?: string;
  /** Units (serial numbers) picked from stock for this line. */
  serials?: string[];
  warranty_months?: number;
  quantity: number;
  unit?: string;
  rate: number;
  discount: number;
  gst_rate: number;
  price_includes_gst?: boolean;
  hsn_code?: string;
};
const newLine = (): Line => ({
  description: '',
  details: '',
  product_number: '',
  model_number: '',
  serial_number: '',
  warranty_months: 0,
  quantity: 1,
  unit: '',
  rate: 0,
  discount: 0,
  gst_rate: 0,
  price_includes_gst: true,
});
const newProduct = () => ({
  name: '',
  sku: '',
  brand: '',
  category: '',
  unit: 'Nos',
  price: 0,
  cost_price: 0,
  gst_rate: 0,
  price_includes_gst: true,
  stock: 0,
  reorder_level: 5,
  warranty_months: 0,
  model_number: '',
  serial_number: '',
  hsn_code: '',
  description: '',
});
const labels = {
  billing: ['Sales & invoices', 'Create bills, edit saved invoices and receive payments.'],
  estimates: ['Estimates & quotations', 'Open, edit or print quotations, then turn them into invoices.'],
  inventory: ['Products & stock', 'Manage products, prices, warranty details and stock levels.'],
  credit: ['Credit accounts · Khata', 'Track customer balances and receive payments on credit sales.'],
};
export default function ShopWorkbench({ mode }: { mode: Mode }) {
  const { setCurrentPage, openEntity, pageParams } = useUIStore();
  // Installment plans for the AutoPay and EMI line under each installment bill.
  const { emis: planList, payments: planPayments } = useShopData(['emis', 'payments']);
  const { staff } = useAccess();
  const canManageStock = !staff || ['owner', 'manager'].includes(staff.role);
  const canDelete = !staff || staff.role === 'owner';
  const [products, setProducts] = useState<any[]>([]),
    [customers, setCustomers] = useState<any[]>([]),
    [invoices, setInvoices] = useState<any[]>([]),
    [estimates, setEstimates] = useState<any[]>([]),
    [accounts, setAccounts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [search, setSearch] = useState(''),
    [filter, setFilter] = useState(mode === 'credit' ? 'khata' : 'all');
  const [editor, setEditor] = useState<any>(null),
    [product, setProduct] = useState<any>(null),
    [preview, setPreview] = useState<any>(null),
    [payment, setPayment] = useState<any>(null),
    [confirm, setConfirm] = useState<any>(null),
    [account, setAccount] = useState<any>(null),
    [customer, setCustomer] = useState<any>(null);
  const [installmentDraft, setInstallmentDraft] = useState<any>(null);
  const [checkout, setCheckout] = useState<{ data: any; output?: 'print' | 'pdf' | 'preview' } | null>(null);
  const [installmentError, setInstallmentError] = useState('');
  const [sendAfterSave, setSendAfterSave] = useState(true),
    [sendAfterPayment, setSendAfterPayment] = useState(true);
  const [importKhata, setImportKhata] = useState(false);
  const [reorder, setReorder] = useState(false);
  const [accountPayment, setAccountPayment] = useState<any>(null);
  const [creditFilters, setCreditFilters] = useState({ ...emptySegment }),
    [bulkCredit, setBulkCredit] = useState<string[] | null>(null);
  const [brandFilter, setBrandFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [scanner, setScanner] = useState<'sale' | 'product' | null>(null);
  const [returnDraft, setReturnDraft] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]),
    [receipt, setReceipt] = useState({ amount: '', mode: 'Cash', payment_date: today(), notes: '' }),
    [settings, setSettings] = useState<any>({ terms: '' }),
    [findProduct, setFindProduct] = useState('');
  const refresh = useRefreshKey(),
    firstLoad = useFirstLoad();
  async function load() {
    // Only the first load replaces the list with "Loading records…"; later reloads
    // (after a save or a change on another device) update it where it stands.
    if (firstLoad.first) setLoading(true);
    try {
      if (mode === 'inventory') {
        const [p, s] = await Promise.all([documentAPI.getProducts(), shopAPI.settings()]);
        setProducts(p.data);
        setSettings(s.data);
        return;
      }
      const [p, c, i, e, a, s] = await Promise.all([
        documentAPI.getProducts(),
        customerAPI.getAll(),
        documentAPI.getInvoices(mode === 'billing'),
        documentAPI.getEstimates(),
        shopAPI.creditAccounts(),
        shopAPI.settings(),
      ]);
      setProducts(p.data);
      setCustomers(c.data);
      setInvoices(i.data.filter((d: any) => !d.emi_id));
      setEstimates(e.data);
      setAccounts(a.data);
      setSettings(s.data);
      if (account) setAccount(a.data.find((x: any) => x.id === account.id) || null);
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      firstLoad.done();
      setLoading(false);
    }
  }
  useEffect(() => {
    void load();
  }, [refresh]);
  // Opened from a customer or another screen with "new bill": start the bill for that customer.
  useEffect(() => {
    if (mode !== 'billing' || pageParams.new !== 'invoice') return;
    setCurrentPage('billing');
    void start(false, pageParams.customer || '');
  }, [pageParams.new]);
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setNotice('');
    try {
      await work();
    } catch (e) {
      setNotice(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const patch = (data: any) => setEditor((d: any) => ({ ...d, ...data }));
  const linePatch = (index: number, data: any) =>
    setEditor((d: any) => ({
      ...d,
      lines: d.lines.map((l: Line, i: number) => (i === index ? { ...l, ...data } : l)),
    }));
  async function start(credit = false, customerId = '', oneTime = false) {
    setSendAfterSave(true);
    await act(async () => {
      const n = oneTime
        ? { data: { number: `ONE-${Date.now()}` } }
        : await shopAPI.nextNumber(mode === 'estimates' ? 'estimates' : credit ? 'credit' : 'invoices');
      setEditor({
        one_time: oneTime,
        show_gst_details: true,
        status: mode === 'estimates' ? 'pending' : undefined,
        number: n.data.number,
        customer_id: customerId,
        issue_date: today(),
        due_date: '',
        valid_until: '',
        sale_type: credit ? 'credit' : 'cash',
        installment_count: newInstallmentDefaults().count,
        installment_day: newInstallmentDefaults().day,
        installment_start_date: newInstallmentDefaults().start,
        finance_reference: '',
        initial_payment: 0,
        payment_mode: 'Cash',
        discount: 0,
        notes: '',
        terms: settings.terms,
        lines: [newLine()],
      });
      setFindProduct('');
    });
  }
  const edit = (d: any) => {
    setSendAfterSave(true);
    setEditor({
      ...d,
      show_gst_details:
        d.show_gst_details ??
        (Number(d.tax_total) > 0 &&
          (['igst', 'cgst_sgst'].includes(d.gst_type) ||
            d.lines.some((l: Line) => l.price_includes_gst === false && l.gst_rate > 0))),
      status: mode === 'estimates' ? quotationStatus(d.status) : d.status,
      lines: d.lines.map((l: Line) => {
        const p = products.find((p) => p.id === l.product_id);
        return {
          ...l,
          unit: l.unit ?? '',
          product_number: l.product_number ?? p?.sku ?? '',
          model_number: l.model_number ?? p?.model_number ?? '',
          serial_number: l.serial_number ?? p?.serial_number ?? '',
          warranty_months: l.warranty_months ?? p?.warranty_months ?? 0,
        };
      }),
      payment_mode: 'Cash',
    });
    setFindProduct('');
  };
  const sums = documentTotals(editor?.lines || [], Number(editor?.discount || 0));
  const fileCharge = editor?.sale_type === 'installment' ? Number(editor.installment_file_charge || 0) : 0;
  /** A new installment bill on AutoPay goes through Razorpay before it is saved. */
  const razorpayFirst =
    !!editor &&
    mode !== 'estimates' &&
    !editor.id &&
    !editor.one_time &&
    editor.sale_type === 'installment' &&
    editor.installment_collection_method === 'Razorpay AutoPay';
  const total = Math.round((sums.total + fileCharge) * 100) / 100;
  function openInstallments(previousSaleType = editor.sale_type) {
    setInstallmentError('');
    setInstallmentDraft({
      ...editor,
      previousSaleType,
      installment_product_name:
        editor.installment_product_name ||
        editor.lines
          .map((line: Line) => line.description)
          .filter(Boolean)
          .join(', '),
      installment_day: editor.installment_day ?? Number((editor.installment_start_date || today()).slice(-2)),
    });
  }
  function useInstallments() {
    const d = installmentDraft;
    const count = Number(d.installment_count),
      day = Number(d.installment_day),
      fee = Number(d.installment_file_charge || 0),
      advance = Number(d.initial_payment || 0);
    if (
      !d.customer_id ||
      !d.installment_product_name?.trim() ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > 120 ||
      !Number.isInteger(day) ||
      day < 1 ||
      day > 31 ||
      !d.installment_start_date ||
      !Number.isFinite(fee) ||
      fee < 0 ||
      !Number.isFinite(advance) ||
      advance < 0 ||
      (sums.total > 0 && advance >= sums.total + fee)
    ) {
      setInstallmentError(
        'Check customer, product name, installments, payment day, start date, file charge and down payment.',
      );
      return;
    }
    const { previousSaleType: _previousSaleType, ...details } = d;
    patch({ ...details, sale_type: 'installment' });
    setInstallmentDraft(null);
  }
  const received =
    editor?.sale_type === 'bajaj'
      ? total
      : editor?.id
        ? Number(editor.paid_amount || 0)
        : editor?.sale_type === 'cash'
          ? total
          : Number(editor?.initial_payment || 0);
  async function save(output?: 'print' | 'pdf' | 'preview') {
    await act(async () => {
      if (!editor.number.trim()) throw new Error('Enter a document number.');
      if (
        editor.lines.some(
          (l: Line) =>
            !l.description.trim() ||
            l.quantity <= 0 ||
            l.rate < 0 ||
            l.discount < 0 ||
            l.discount > l.quantity * l.rate,
        ) ||
        editor.discount < 0 ||
        editor.discount > sums.base
      )
        throw new Error('Check item descriptions, quantities, prices and discounts.');
      const data = {
        ...editor,
        initial_payment:
          editor.sale_type === 'bajaj'
            ? Number(editor.id ? (editor.down_payment ?? editor.paid_amount ?? 0) : editor.initial_payment || 0)
            : received,
      };
      if (output === 'preview') {
        setPreview({
          kind: mode === 'estimates' ? 'estimates' : 'invoices',
          doc: { number: editor.number },
          draft: data,
        });
        return;
      }
      if (editor.one_time) {
        if (!editor.customer_id) throw new Error('Select or add a customer for the one-time invoice.');
        await documentAPI.previewOneTime(data);
        setPreview({ kind: 'invoices', doc: { number: editor.number }, draft: data, autoAction: output });
        setNotice('One-time invoice ready. Customer is saved; no sale, payment or stock record was created.');
        return;
      }
      // A new installment bill on Razorpay AutoPay: make sure Razorpay can be reached before anything is saved.
      const wantsAutopay =
        mode !== 'estimates' &&
        !editor.id &&
        editor.sale_type === 'installment' &&
        editor.installment_collection_method === 'Razorpay AutoPay';
      if (wantsAutopay && !(await razorpayStatus()).configured)
        throw new Error(
          'Razorpay AutoPay cannot be reached right now, so the bill was not saved. Check the internet and try again, or choose another collection method.',
        );
      // Razorpay first: the checkout window creates AutoPay, then saves the bill.
      if (wantsAutopay) {
        setCheckout({ data, output });
        return;
      }
      const r =
        mode === 'estimates'
          ? editor.id
            ? await documentAPI.updateEstimate(editor.id, data)
            : await documentAPI.createEstimate(data)
          : editor.id
            ? await documentAPI.updateInvoice(editor.id, data)
            : await documentAPI.createInvoice(data);
      if (sendAfterSave && customers.find((c) => c.id === editor.customer_id)?.mobile)
        sendDocumentSms({
          kind: mode === 'estimates' ? 'estimates' : 'invoices',
          id: r.data.id,
          number: r.data.number,
          message: documentMessage(r.data, customers, mode === 'estimates' ? 'estimates' : 'invoices'),
        });
      setEditor(null);
      if (output)
        setPreview({ kind: mode === 'estimates' ? 'estimates' : 'invoices', doc: r.data, autoAction: output });
      await load();
      if (mode !== 'estimates')
        toast(`${r.data.number} saved${r.data.installment_plan_id ? ' with an installment plan' : ''}.`, {
          action: r.data.installment_plan_id
            ? { label: 'Open installments', run: () => openEntity('plan', r.data.installment_plan_id) }
            : { label: 'Open', run: () => openEntity('invoice', r.data.id) },
        });
      else toast(`${r.data.number} saved.`);
    });
  }
  async function showPayment(d: any) {
    setSendAfterPayment(true);
    await act(async () => {
      setHistory((await documentAPI.getInvoicePayments(d.id)).data);
      setPayment(d);
      setReceipt({ amount: '', mode: 'Cash', payment_date: today(), notes: '' });
    });
  }
  function addProduct(p: any) {
    const l = {
      ...newLine(),
      product_id: p.id,
      unit: '',
      description: p.name,
      product_number: p.sku || '',
      model_number: p.model_number || '',
      serial_number: p.serial_number || '',
      warranty_months: Number(p.warranty_months || 0),
      details: p.description || '',
      rate: Number(p.price),
      gst_rate: Number(p.gst_rate || 0),
      price_includes_gst: p.price_includes_gst !== false,
      hsn_code: p.hsn_code || '',
    };
    setEditor((d: any) => {
      const existing = d.lines.findIndex(
        (x: Line) =>
          x.product_id === p.id &&
          x.description === l.description &&
          (x.details || '') === l.details &&
          (x.product_number || '') === l.product_number &&
          (x.model_number || '') === l.model_number &&
          (x.serial_number || '') === l.serial_number &&
          Number(x.warranty_months || 0) === l.warranty_months &&
          (x.unit ?? '') === l.unit &&
          x.rate === l.rate &&
          x.gst_rate === l.gst_rate &&
          !!x.price_includes_gst === l.price_includes_gst &&
          !x.discount,
      );
      return {
        ...d,
        lines:
          existing >= 0
            ? d.lines.map((x: Line, i: number) => (i === existing ? { ...x, quantity: Number(x.quantity) + 1 } : x))
            : d.lines.length === 1 && !d.lines[0].description
              ? [l]
              : [...d.lines, l],
      };
    });
    setFindProduct('');
  }
  // Search is forgiving: words in any order, partial words and small typos.
  const docs = smartFilter(
    (mode === 'estimates' ? estimates : invoices).filter(
      (d) =>
        (mode !== 'billing' || (filter === 'deleted' ? !!d.deleted_at : !d.deleted_at)) &&
        (mode !== 'estimates' || filter === 'all' || quotationStatus(d.status) === filter) &&
        (filter !== 'due' || Number(d.remaining_amount) > 0) &&
        (filter !== 'paid' || Number(d.remaining_amount) === 0),
    ),
    search,
    (d) =>
      `${d.number} ${d.customer_name || ''} ${d.customer_mobile || ''} ${(d.lines || []).map((l: any) => l.description).join(' ')}`,
  );
  const brands = productBrands(products);
  const brandOptions = productBrands(products, product?.brand);
  const chooseBrand = (name: string) =>
    setProduct((draft: any) => ({
      ...draft,
      brand: brands.find((brand) => categoryKey(brand) === categoryKey(name)) || categoryName(name),
    }));
  const categories = productCategories(products);
  const categoryOptions = productCategories(products, product?.category);
  const ps = smartFilter(
    products.filter(
      (p) =>
        (filter !== 'low' || p.stock <= (p.reorder_level ?? 5)) &&
        (!brandFilter ||
          (brandFilter === 'unbranded' ? !categoryKey(p.brand) : brandFilter === `brand:${categoryKey(p.brand)}`)) &&
        (!categoryFilter ||
          (categoryFilter === 'uncategorized'
            ? !categoryKey(p.category)
            : categoryFilter === `category:${categoryKey(p.category)}`)),
    ),
    search,
    (p) => `${p.name} ${p.sku} ${p.brand} ${p.model_number} ${p.category || ''} ${p.hsn_code || ''}`,
  );
  const chooseCategory = (name: string) =>
    setProduct((draft: any) => ({
      ...draft,
      category: categories.find((category) => categoryKey(category) === categoryKey(name)) || categoryName(name),
    }));
  const khataAccounts = accounts.filter((a) => a.invoices.length > 0 || a.ledger_entries?.length > 0);
  const overdueAccount = (a: any) =>
    a.invoices.some((bill: any) => Number(bill.remaining_amount) > 0 && bill.due_date && bill.due_date < today());
  const acs = sortAccounts(
    smartFilter(accounts, search, (a) => `${a.name} ${a.mobile} ${a.city || ''} ${a.address || ''}`).filter(
      (a) =>
        matchesSegment(a, creditFilters) &&
        (filter === 'khata'
          ? a.invoices.length > 0 || a.ledger_entries?.length > 0
          : filter === 'due'
            ? a.balance > 0
            : filter === 'overdue'
              ? overdueAccount(a)
              : filter === 'paid'
                ? (a.invoices.length > 0 || a.ledger_entries?.length > 0) && Number(a.balance) === 0
                : filter === 'none'
                  ? a.invoices.length === 0 && !a.ledger_entries?.length
                  : filter === 'advance'
                    ? Number(a.balance) < 0
                    : true),
    ),
    creditFilters.sort,
  );
  const creditCities = Array.from(new Set(accounts.map((a) => String(a.city || '').trim()).filter(Boolean))).sort();
  async function exportKhata() {
    const csv = [
      ['Customer', 'Mobile', 'City', 'Total billed', 'Received', 'Balance due', 'Overdue balance', 'Last purchase'],
      ...acs.map((a) => [
        a.name,
        a.mobile,
        a.city || '',
        a.total,
        a.paid,
        a.balance,
        overdueBalance(a),
        lastPurchase(a),
      ]),
    ]
      .map((row) =>
        row
          .map((value) => {
            let cell = String(value ?? '');
            if (/^[=+@\-\t\r]/.test(cell)) cell = "'" + cell;
            return '"' + cell.replace(/"/g, '""') + '"';
          })
          .join(','),
      )
      .join('\r\n');
    await saveDownload(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), `khata-${today()}.csv`);
  }
  const sum = (list: any[], key: string) =>
    list
      .filter((d) => !d.returned_at && !d.deleted_at)
      .reduce((n, x) => n + Number(x[key] || 0) - (key === 'total' ? Number(x.returned_total || 0) : 0), 0);
  const actions = (d: any) =>
    d.imported_ledger ? (
      <span className="shop-badge">Imported khata entry</span>
    ) : d.ledger_credit_applied > 0 ? (
      <ActionMenu label={d.number}>
        <button onClick={() => setPreview({ kind: 'invoices', doc: d })}>Open original bill</button>
        <button onClick={() => setAccountPayment(account)}>Receive account payment</button>
      </ActionMenu>
    ) : d.deleted_at ? (
      <ActionMenu label={d.number}>
        <button onClick={() => setPreview({ kind: 'invoices', doc: d })}>
          <FileText size={14} />
          Open archived invoice
        </button>
      </ActionMenu>
    ) : (
      <ActionMenu label={d.number}>
        <button onClick={() => openEntity('invoice', d.id)}>
          <FileText size={14} />
          Open details
        </button>
        <button onClick={() => setPreview({ kind: 'invoices', doc: d })}>
          <Printer size={14} />
          View / Print
        </button>
        <button
          disabled={!!d.emi_id || !!d.installment_plan_id || !!d.returned_at || !!d.returned_total}
          onClick={() => edit(d)}
        >
          <Pencil size={14} />
          Edit
        </button>
        <CustomerMessageActions
          message={documentMessage(d, customers)}
          document={{ kind: 'invoices', id: d.id, number: d.number }}
        />
        <button disabled={!!d.emi_id || !!d.installment_plan_id || !!d.returned_at} onClick={() => void showPayment(d)}>
          <Wallet size={14} />
          {d.sale_type === 'bajaj' ? 'Payment history' : 'Receive'}
        </button>
        {d.installment_plan_id && (
          <button onClick={() => openEntity('plan', d.installment_plan_id)}>Installments</button>
        )}
        <button
          disabled={!!d.returned_at || !!d.installment_plan_id || !canManageStock}
          onClick={() => setReturnDraft({ invoice: d, reason: '', mode: 'Cash', date: today() })}
        >
          Return
        </button>
        <button
          disabled={!canDelete || !!d.emi_id || !!d.returned_at || !!d.returned_total}
          className="danger"
          onClick={() => setConfirm({ kind: 'invoices', doc: d })}
        >
          <Trash2 size={14} />
          Delete
        </button>
      </ActionMenu>
    );
  const productFields = [
    ['name', 'Product name *', 'text'],
    ['sku', 'Item code / barcode', 'text'],
    ['brand', 'Brand', 'text'],
    ['category', 'Category', 'text'],
    ['price', 'Selling price (₹)', 'number'],
    ['cost_price', 'Purchase cost (₹)', 'number'],
    ['stock', 'Stock quantity', 'number'],
    ['unit', 'Unit (Nos, Mtr, Box)', 'text'],
    ['reorder_level', 'Low-stock alert at', 'number'],
    ['model_number', 'Model number', 'text'],
    ['serial_number', 'Serial number', 'text'],
    ['gst_rate', 'GST rate (%)', 'number'],
    ['hsn_code', 'HSN code', 'text'],
    ['warranty_months', 'Warranty (months)', 'number'],
  ];
  return (
    <main
      className={`shop-page ${editor ? 'editing-document' : ''}`}
      aria-busy={busy}
      data-editing={editor ? 'true' : undefined}
    >
      {importKhata && <KhataImport onClose={() => setImportKhata(false)} onSaved={load} />}
      {accountPayment && (
        <AccountPayment account={accountPayment} onClose={() => setAccountPayment(null)} onSaved={load} />
      )}
      {bulkCredit && <BulkSms customerIds={bulkCredit} onClose={() => setBulkCredit(null)} />}
      {reorder && (
        <ReorderList
          products={products}
          shopName={settings.name || 'ShopSuite'}
          onClose={() => setReorder(false)}
        />
      )}
      {notice && <Notice message={notice} onDismiss={() => setNotice('')} />}
      {!editor && (
        <>
          <header className="shop-page-header">
            <div>
              <p className="shop-eyebrow">
                ShopSuite / {mode === 'inventory' ? 'Stock' : mode === 'credit' ? 'Customers' : 'Sales'}
              </p>
              <h1>{labels[mode][0]}</h1>
              <p>{labels[mode][1]}</p>
            </div>
            <div className="shop-actions">
              {mode === 'credit' && (
                <>
                  {canManageStock && (
                    <button className="shop-secondary" onClick={() => setImportKhata(true)}>
                      Import Khatabook
                    </button>
                  )}
                  <button
                    className="shop-secondary"
                    disabled={loading || busy || !acs.length || !!segmentProblem(creditFilters)}
                    onClick={() => void act(exportKhata)}
                  >
                    Export filtered CSV
                  </button>
                  {import.meta.env.VITE_FIREBASE_ONLY === '1' && (
                    <button
                      className="shop-secondary"
                      disabled={loading || !acs.length}
                      onClick={() => setBulkCredit(acs.map((a) => a.id))}
                    >
                      SMS filtered customers
                    </button>
                  )}
                </>
              )}
              {mode === 'billing' && (
                <button className="shop-secondary" disabled={busy} onClick={() => void start(false, '', true)}>
                  One Time Invoice
                </button>
              )}
              {mode === 'billing' && (
                <button className="shop-secondary" disabled={busy} onClick={() => void start(true)}>
                  New credit sale
                </button>
              )}
              {mode === 'inventory' && canManageStock && (
                <button className="shop-secondary" disabled={loading} onClick={() => setReorder(true)}>
                  Reorder list
                </button>
              )}
              <button
                className="shop-primary"
                disabled={busy || (mode === 'inventory' && !canManageStock)}
                onClick={() =>
                  mode === 'inventory'
                    ? setProduct(newProduct())
                    : mode === 'credit'
                      ? setCustomer(emptyCustomer())
                      : void start()
                }
              >
                <Plus size={17} />
                {mode === 'inventory'
                  ? 'Add product'
                  : mode === 'credit'
                    ? 'Add customer'
                    : mode === 'estimates'
                      ? 'New estimate'
                      : 'New invoice'}
              </button>
            </div>
          </header>
          <div className="shop-stats">
            {mode === 'inventory' ? (
              <>
                <Stat label="Active products" value={products.length} />
                <Stat label="Stock at cost" value={money(products.reduce((n, p) => n + p.stock * p.cost_price, 0))} />
                <Stat label="Low stock" value={products.filter((p) => p.stock <= (p.reorder_level ?? 5)).length} />
              </>
            ) : mode === 'credit' ? (
              <>
                <Stat label="Khata customers" value={khataAccounts.length} />
                <Stat
                  label="Outstanding credit"
                  value={money(
                    sum(
                      accounts.filter((a) => Number(a.balance) > 0),
                      'balance',
                    ),
                  )}
                />
                <Stat
                  label="Overdue credit"
                  value={money(accounts.reduce((n, a) => n + overdueBalance(a), 0))}
                  hint={`${accounts.filter(overdueAccount).length} accounts need follow-up`}
                />
                <Stat
                  label="Customers with dues"
                  value={accounts.filter((a) => a.balance > 0).length}
                  hint={`Advance credit ${money(-accounts.filter((a) => a.balance < 0).reduce((n, a) => n + Number(a.balance), 0))}`}
                />
              </>
            ) : mode === 'estimates' ? (
              <>
                <Stat label="Saved estimates" value={estimates.length} />
                <Stat
                  label="Pending quotations"
                  value={estimates.filter((e) => quotationStatus(e.status) === 'pending').length}
                />
                <Stat label="Quoted value" value={money(sum(estimates, 'total'))} />
              </>
            ) : (
              <>
                <Stat label="Sales billed" value={money(sum(invoices, 'total'))} />
                <Stat label="Received" value={money(sum(invoices, 'paid_amount'))} />
                <Stat label="Outstanding" value={money(sum(invoices, 'remaining_amount'))} />
              </>
            )}
          </div>
          <section className="shop-card">
            <div className="shop-toolbar">
              <div className="shop-search">
                <Search size={17} />
                <input
                  aria-label="Search records"
                  placeholder={
                    mode === 'inventory'
                      ? 'Search product, barcode, brand, model or category'
                      : mode === 'credit'
                        ? 'Search customer, mobile, city or address'
                        : 'Search number, customer or mobile'
                  }
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className="shop-actions">
                {mode === 'inventory' && (
                  <select
                    aria-label="Filter by category"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                  >
                    <option value="">All categories</option>
                    <option value="uncategorized">
                      Uncategorized ({products.filter((p) => !categoryKey(p.category)).length})
                    </option>
                    {categories.map((category) => (
                      <option key={categoryKey(category)} value={`category:${categoryKey(category)}`}>
                        {category} ({products.filter((p) => categoryKey(p.category) === categoryKey(category)).length})
                      </option>
                    ))}
                  </select>
                )}
                {mode === 'inventory' && (
                  <select
                    aria-label="Filter by brand"
                    value={brandFilter}
                    onChange={(e) => setBrandFilter(e.target.value)}
                  >
                    <option value="">All brands</option>
                    <option value="unbranded">No brand ({products.filter((p) => !categoryKey(p.brand)).length})</option>
                    {brands.map((brand) => (
                      <option key={categoryKey(brand)} value={`brand:${categoryKey(brand)}`}>
                        {brand} ({products.filter((p) => categoryKey(p.brand) === categoryKey(brand)).length})
                      </option>
                    ))}
                  </select>
                )}
                <select aria-label="Filter records" value={filter} onChange={(e) => setFilter(e.target.value)}>
                  {mode === 'credit' ? (
                    <>
                      <option value="khata">Khata customers ({khataAccounts.length})</option>
                      <option value="due">Balance due ({accounts.filter((a) => a.balance > 0).length})</option>
                      <option value="overdue">Overdue ({accounts.filter(overdueAccount).length})</option>
                      <option value="paid">
                        Settled accounts ({khataAccounts.filter((a) => Number(a.balance) === 0).length})
                      </option>
                      <option value="none">No Khata transactions ({accounts.length - khataAccounts.length})</option>
                      <option value="advance">
                        Advance balances ({accounts.filter((a) => Number(a.balance) < 0).length})
                      </option>
                      <option value="all">All customers ({accounts.length})</option>
                    </>
                  ) : (
                    <option value="all">All records</option>
                  )}
                  {mode === 'estimates' &&
                    Object.entries(quotationLabels).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label} ({estimates.filter((d) => quotationStatus(d.status) === value).length})
                      </option>
                    ))}
                  {mode === 'inventory' ? (
                    <option value="low">Low stock</option>
                  ) : (
                    !['estimates', 'credit'].includes(mode) && (
                      <>
                        <option value="due">Balance due</option>
                        {mode === 'billing' && (
                          <>
                            <option value="paid">Fully paid</option>
                            <option value="deleted">
                              Deleted invoices ({invoices.filter((d) => d.deleted_at).length})
                            </option>
                          </>
                        )}
                      </>
                    )
                  )}
                </select>
                {mode === 'inventory' && (
                  <button
                    disabled={busy || !canManageStock}
                    onClick={() =>
                      void act(async () => {
                        const r = await documentAPI.importProducts();
                        await load();
                        setNotice(`${r.data.imported} imported; ${r.data.skipped} existing items skipped.`);
                      })
                    }
                  >
                    Import items.csv
                  </button>
                )}
              </div>
            </div>
            {mode === 'billing' && (
              <div className="inventory-filter-summary">
                <span role="status">
                  {filter === 'deleted'
                    ? 'Deleted invoice archive. Open or print a copy. These records are excluded from sales, stock and balances.'
                    : 'Older deleted records are available under Deleted invoices.'}
                </span>
                {(search || filter !== 'all') && (
                  <button
                    className="shop-secondary"
                    onClick={() => {
                      setSearch('');
                      setFilter('all');
                    }}
                  >
                    Show all active invoices
                  </button>
                )}
              </div>
            )}
            {mode === 'credit' && (
              <>
                <div className="khata-presets">
                  {[
                    ['khata', 'All khata'],
                    ['due', 'Balance due'],
                    ['overdue', 'Overdue'],
                    ['paid', 'Settled'],
                  ].map(([id, label]) => (
                    <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
                      {label}
                    </button>
                  ))}
                </div>
                <details className="khata-advanced">
                  <summary>
                    Custom filters & sorting
                    {JSON.stringify(creditFilters) !== JSON.stringify(emptySegment) && (
                      <span className="shop-badge">Active filters</span>
                    )}
                  </summary>
                  <SegmentFilters value={creditFilters} onChange={setCreditFilters} cities={creditCities} />
                </details>
                <div className="inventory-filter-summary">
                  <span role="status">
                    Showing {acs.length} of {accounts.length} customers | Filtered balance{' '}
                    {money(acs.reduce((n, a) => n + Number(a.balance || 0), 0))}
                  </span>
                  <button
                    className="shop-secondary"
                    onClick={() => {
                      setSearch('');
                      setFilter('khata');
                      setCreditFilters({ ...emptySegment });
                    }}
                  >
                    Reset filters
                  </button>
                </div>
              </>
            )}
            {mode === 'inventory' && (
              <div className="inventory-filter-summary">
                <span role="status">
                  Showing {ps.length} of {products.length} products
                </span>
                {(search || filter !== 'all' || categoryFilter || brandFilter) && (
                  <button
                    className="shop-secondary"
                    onClick={() => {
                      setSearch('');
                      setFilter('all');
                      setCategoryFilter('');
                      setBrandFilter('');
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            )}
            {loading ? (
              <Empty>Loading records…</Empty>
            ) : (
              <div className="shop-table-wrap">
                <table
                  className={`shop-table ${mode === 'inventory' ? 'phone-products' : mode === 'credit' ? 'phone-khata' : 'phone-docs'}`}
                >
                  <thead>
                    {mode === 'inventory' ? (
                      <tr>
                        <th>Product</th>
                        <th>Category</th>
                        <th>Price / cost</th>
                        <th>Stock</th>
                        <th>Warranty</th>
                        <th>Actions</th>
                      </tr>
                    ) : mode === 'credit' ? (
                      <tr>
                        <th>Customer</th>
                        <th>Total debits / bills</th>
                        <th>Received</th>
                        <th>Balance</th>
                        <th>Actions</th>
                      </tr>
                    ) : (
                      <tr>
                        <th>{mode === 'estimates' ? 'Estimate' : 'Invoice'}</th>
                        <th>Customer</th>
                        <th>Total</th>
                        <th>{mode === 'estimates' ? 'Status' : 'Payment'}</th>
                        <th>Actions</th>
                      </tr>
                    )}
                  </thead>
                  <tbody>
                    {mode === 'inventory'
                      ? ps.map((p) => (
                          <tr key={p.id}>
                            <td>
                              <strong>{p.name}</strong>
                              <small>
                                {p.sku || 'No item code'} · {p.brand || 'No brand'}{' '}
                                {p.model_number && `· ${p.model_number}`}
                              </small>
                            </td>
                            <td>{categoryName(p.category) || 'Uncategorized'}</td>
                            <td>
                              {money(p.price)}
                              <small>Cost {money(p.cost_price)}</small>
                            </td>
                            <td>
                              <span className={`shop-badge ${p.stock <= (p.reorder_level ?? 5) ? 'warning' : ''}`}>
                                {p.stock} {p.unit || 'Nos'}
                                {p.stock <= (p.reorder_level ?? 5) ? ' · low' : ''}
                              </span>
                            </td>
                            <td>
                              <small>{p.warranty_months || 0} months warranty</small>
                            </td>
                            <td>
                              <ActionMenu label={p.name}>
                                <button
                                  disabled={!canManageStock}
                                  onClick={() => setProduct({ ...newProduct(), ...p })}
                                >
                                  <Pencil size={14} />
                                  Edit
                                </button>
                                <button
                                  disabled={!canDelete}
                                  className="danger"
                                  onClick={() => setConfirm({ kind: 'products', doc: p })}
                                >
                                  <Trash2 size={14} />
                                  Delete
                                </button>
                              </ActionMenu>
                            </td>
                          </tr>
                        ))
                      : mode === 'credit'
                        ? acs.map((a) => (
                            <tr key={a.id}>
                              <td>
                                <button className="khata-customer" onClick={() => setAccount(a)}>
                                  {a.name}
                                </button>
                                <small>
                                  {a.mobile} | {a.city || a.address || 'No address'}
                                </small>
                                <small>
                                  Last purchase {lastPurchase(a) ? formatDate(lastPurchase(a)) : '-'} | {a.invoices.length} bills
                                </small>
                              </td>
                              <td>{money(a.total)}</td>
                              <td>{money(a.paid)}</td>
                              <td>
                                <strong>{money(a.balance)}</strong>
                                <small className={overdueBalance(a) > 0 ? 'khata-overdue' : ''}>
                                  {overdueBalance(a) > 0
                                    ? `${money(overdueBalance(a))} overdue`
                                    : Number(a.balance) > 0
                                      ? 'Not overdue'
                                      : Number(a.balance) < 0
                                        ? 'Advance credit'
                                        : a.invoices.length || a.ledger_entries?.length
                                          ? 'Settled'
                                          : 'No transactions'}
                                </small>
                              </td>
                              <td>
                                <ActionMenu label={a.name}>
                                  <button onClick={() => setAccount(a)}>Open khata</button>
                                  <button disabled={Number(a.balance) <= 0} onClick={() => setAccountPayment(a)}>
                                    Receive account payment
                                  </button>
                                  <CustomerMessageActions message={accountMessage(a)} label="SMS balance" />
                                  <button onClick={() => void start(true, a.id)}>Credit sale</button>
                                </ActionMenu>
                              </td>
                            </tr>
                          ))
                        : docs.map((d) => (
                            <tr key={d.id}>
                              <td>
                                <strong>
                                  {mode === 'estimates' ? (
                                    d.number
                                  ) : (
                                    <EntityLink kind="invoice" id={d.id}>
                                      {d.number}
                                    </EntityLink>
                                  )}
                                </strong>
                                <small>
                                  {formatDate(d.issue_date)}
                                  {d.due_date && ` · Due ${formatDate(d.due_date)}`}
                                </small>
                              </td>
                              <td>
                                {d.customer_id ? (
                                  <EntityLink kind="customer" id={d.customer_id}>
                                    {d.customer_name || 'Customer'}
                                  </EntityLink>
                                ) : (
                                  d.customer_name || 'Walk-in customer'
                                )}
                                <small>{d.customer_mobile}</small>
                              </td>
                              <td>{money(d.total)}</td>
                              <td>
                                <span className={`shop-badge ${Number(d.remaining_amount) > 0 ? 'warning' : ''}`}>
                                  {mode === 'estimates' ? (
                                    d.status === 'converted' ? (
                                      <span className="quotation-invoiced">Invoiced</span>
                                    ) : (
                                      <select
                                        className={`quotation-status ${quotationStatus(d.status)}`}
                                        aria-label={`Status for ${d.number}`}
                                        value={quotationStatus(d.status)}
                                        disabled={busy}
                                        onChange={(e) =>
                                          void act(async () => {
                                            await documentAPI.updateEstimate(d.id, { status: e.target.value });
                                            await load();
                                            setNotice(`${d.number} status updated.`);
                                          })
                                        }
                                      >
                                        {['pending', 'accepted', 'denied'].map((status) => (
                                          <option key={status} value={status}>
                                            {quotationLabels[status]}
                                          </option>
                                        ))}
                                      </select>
                                    )
                                  ) : d.deleted_at ? (
                                    'Deleted (archive)'
                                  ) : d.returned_at ? (
                                    'Returned'
                                  ) : d.sale_type === 'bajaj' ? (
                                    `Down Payment ${money(d.down_payment ?? d.paid_amount)}`
                                  ) : Number(d.remaining_amount) === 0 ? (
                                    'Paid'
                                  ) : (
                                    `Due ${money(d.remaining_amount ?? d.total)}`
                                  )}
                                </span>
                                {d.installment_plan_id && !d.deleted_at && (
                                  <InstallmentBrief
                                    plan={planList.find((e) => e.id === d.installment_plan_id)}
                                    payments={planPayments}
                                  />
                                )}
                              </td>
                              <td>
                                {mode === 'billing' ? (
                                  actions(d)
                                ) : (
                                  <ActionMenu label={d.number}>
                                    <button onClick={() => setPreview({ kind: 'estimates', doc: d })}>
                                      <FileText size={14} />
                                      Open
                                    </button>
                                    <CustomerMessageActions
                                      message={documentMessage(d, customers, 'estimates')}
                                      document={{ kind: 'estimates', id: d.id, number: d.number }}
                                    />
                                    <button disabled={d.status === 'converted'} onClick={() => edit(d)}>
                                      <Pencil size={14} />
                                      Edit
                                    </button>
                                    <button
                                      disabled={busy || d.status === 'converted'}
                                      onClick={() =>
                                        void act(async () => {
                                          const r = await documentAPI.convertEstimate(d.id);
                                          await load();
                                          toast(`Invoice ${r.data.number} created from the estimate.`, {
                                            action: {
                                              label: 'Open invoice',
                                              run: () => openEntity('invoice', r.data.id),
                                            },
                                          });
                                        })
                                      }
                                    >
                                      Create invoice
                                    </button>
                                    <button
                                      disabled={!canDelete}
                                      className="danger"
                                      onClick={() => setConfirm({ kind: 'estimates', doc: d })}
                                    >
                                      <Trash2 size={14} />
                                      Delete
                                    </button>
                                  </ActionMenu>
                                )}
                              </td>
                            </tr>
                          ))}
                  </tbody>
                </table>
                {!(mode === 'inventory' ? ps : mode === 'credit' ? acs : docs).length && (
                  <Empty>
                    {mode === 'inventory'
                      ? 'No products match these filters. Clear filters or add a product.'
                      : 'No matching records. Use the New / Add button above to get started.'}
                  </Empty>
                )}
              </div>
            )}
          </section>
        </>
      )}
      {editor && (
        <DocumentEditorPage
          title={`${editor.one_time ? 'One Time' : editor.id ? 'Edit' : 'New'} ${mode === 'estimates' ? 'estimate' : 'invoice'} ${editor.number}`}
          backLabel={
            mode === 'estimates'
              ? 'Back to estimates'
              : mode === 'credit'
                ? 'Back to credit accounts'
                : 'Back to invoices'
          }
          onClose={() => setEditor(null)}
        >
          {editor.one_time && (
            <p className="one-time-note">
              Print-only invoice. Customer data is saved; sales, payments and stock are unchanged. Download the PDF if
              you need a copy later.
            </p>
          )}
          <div className="shop-form-grid">
            <Field label={mode === 'estimates' ? 'Estimate number *' : 'Invoice number *'}>
              <input value={editor.number} onChange={(e) => patch({ number: e.target.value })} />
            </Field>
            <Field label="GST type">
              <select value={editor.gst_type || 'unspecified'} onChange={(e) => patch({ gst_type: e.target.value })}>
                <option value="unspecified">GST - choose split if applicable</option>
                <option value="cgst_sgst">CGST + SGST</option>
                <option value="igst">IGST</option>
              </select>
            </Field>
            <Field label="Date">
              <input type="date" value={editor.issue_date} onChange={(e) => patch({ issue_date: e.target.value })} />
            </Field>
            <CustomerSelector
              key={editor.id || 'new'}
              customers={customers}
              value={editor.customer_id || ''}
              onChange={(id) => patch({ customer_id: id })}
              onAdd={() => setCustomer(emptyCustomer())}
            />
            {mode === 'estimates' && (
              <Field label="Document type">
                <select value={editor.title || 'Quotation'} onChange={(e) => patch({ title: e.target.value })}>
                  <option>Estimate</option>
                  <option>Quotation</option>
                </select>
              </Field>
            )}
            {mode === 'estimates' && (
              <Field label="Quotation status">
                <select
                  aria-label="Quotation status"
                  value={quotationStatus(editor.status)}
                  onChange={(e) => patch({ status: e.target.value })}
                >
                  {['pending', 'accepted', 'denied'].map((status) => (
                    <option key={status} value={status}>
                      {quotationLabels[status]}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            {mode === 'estimates' && (
              <Field label="Valid until">
                <input
                  type="date"
                  value={editor.valid_until || ''}
                  onChange={(e) => patch({ valid_until: e.target.value })}
                />
              </Field>
            )}
          </div>
          <div className="shop-editor-section">
            <h3>Items</h3>
            <div className="invoice-item-search-row">
              <div className="shop-search">
                <Search size={17} />
                <input
                  aria-label="Find a product"
                  placeholder="Search item / barcode / model"
                  value={findProduct}
                  onChange={(e) => setFindProduct(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const code = findProduct.trim().toLowerCase();
                      const found = products.filter((p) => String(p.sku || '').toLowerCase() === code);
                      if (found.length === 1) {
                        addProduct(found[0]);
                        setNotice(`Added ${found[0].name}`);
                      } else
                        setNotice(
                          found.length
                            ? 'Multiple products share this barcode. Choose a product below.'
                            : 'Barcode not found. Search or add the product in Products & stock.',
                        );
                    }
                  }}
                />
              </div>
              <button className="shop-secondary invoice-camera-button" onClick={() => setScanner('sale')}>
                Scan barcode with camera
              </button>
            </div>
            {findProduct && (
              <div className="shop-product-results">
                {smartRank(
                  products,
                  findProduct,
                  (p) => `${p.name} ${p.sku} ${p.model_number} ${p.brand || ''} ${p.category || ''}`,
                )
                  .slice(0, 8)
                  .map((p) => (
                    <button key={p.id} onClick={() => addProduct(p)}>
                      <strong>{p.name}</strong>
                      <span>
                        {money(p.price)} · Stock {p.stock}
                      </span>
                    </button>
                  ))}
              </div>
            )}
            <div className="invoice-item-list">
              {editor.lines.map((l: Line, i: number) => (
                <section className="invoice-item-card" key={i}>
                  <button
                    type="button"
                    className="invoice-item-remove"
                    aria-label={`Remove item ${i + 1}`}
                    disabled={editor.lines.length === 1}
                    onClick={() => patch({ lines: editor.lines.filter((_l: Line, j: number) => j !== i) })}
                  >
                    <Trash2 size={16} />
                  </button>
                  <div className="invoice-item-main">
                    <Field label="Product / service">
                      <input
                        aria-label={`Item ${i + 1} description`}
                        value={l.description}
                        placeholder="Product / service name"
                        onChange={(e) => linePatch(i, { description: e.target.value })}
                      />
                    </Field>
                    <Field label="Unit">
                      <select
                        aria-label={`Item ${i + 1} unit`}
                        value={l.unit ?? ''}
                        onChange={(e) => linePatch(i, { unit: e.target.value })}
                      >
                        {Array.from(new Set(['', 'Nos', 'Box', 'Mtr', 'Roll', 'Set', 'Kg', 'Ltr', l.unit ?? ''])).map(
                          (unit) => (
                            <option key={unit} value={unit}>
                              {unit === ''
                                ? 'No unit'
                                : unit === 'Nos'
                                  ? 'Item (pc)'
                                  : unit === 'Box'
                                    ? 'Box (bx)'
                                    : unit === 'Roll'
                                      ? 'Roll (rl)'
                                      : unit}
                            </option>
                          ),
                        )}
                      </select>
                    </Field>
                    {(['quantity', 'rate', 'discount'] as const).map((k) => (
                      <Field key={k} label={k === 'quantity' ? 'Qty' : k === 'rate' ? 'Rate ₹' : 'Discount ₹'}>
                        <NumberInput
                          aria-label={`Item ${i + 1} ${k}`}
                          type="number"
                          min={k === 'quantity' ? '0.01' : '0'}
                          step="0.01"
                          value={l[k]}
                          onChange={(e) => linePatch(i, { [k]: Number(e.target.value) })}
                        />
                      </Field>
                    ))}
                    <Field label={'Total \u20B9'}>
                      <output className="invoice-line-total" aria-label={`Item ${i + 1} total`} aria-live="polite">
                        {money(documentTotals([l]).total)}
                      </output>
                    </Field>
                  </div>
                  {mode !== 'estimates' && !editor.one_time && l.product_id && (
                    <SerialPicker
                      productId={l.product_id}
                      invoiceId={editor.id}
                      quantity={Number(l.quantity) || 0}
                      value={l.serials || []}
                      taken={editor.lines.flatMap((x: Line, j: number) =>
                        j !== i && x.product_id === l.product_id ? x.serials || [] : [],
                      )}
                      onChange={(serials) => linePatch(i, { serials, serial_number: serials.join(', ') })}
                    />
                  )}
                  <details className="invoice-item-extra">
                    <summary>View more</summary>{' '}
                    <div className="shop-form-grid mt-3">
                      <Field label="GST rate (%)">
                        <NumberInput
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          value={l.gst_rate || 0}
                          onChange={(e) => linePatch(i, { gst_rate: Number(e.target.value) })}
                        />
                      </Field>
                      <label className="shop-checkbox">
                        <input
                          type="checkbox"
                          checked={l.price_includes_gst !== false}
                          onChange={(e) => linePatch(i, { price_includes_gst: e.target.checked })}
                        />
                        Price includes GST
                      </label>
                      <Field label="HSN code">
                        <input value={l.hsn_code || ''} onChange={(e) => linePatch(i, { hsn_code: e.target.value })} />
                      </Field>
                      <p className="text-sm">
                        {l.price_includes_gst ? 'Included GST' : 'GST added'}: {money(documentTotals([l]).tax)}
                      </p>
                    </div>
                    <div className="invoice-item-extra-grid">
                      <Field label="Details / warranty notes">
                        <textarea
                          aria-label={`Item ${i + 1} details / warranty`}
                          rows={2}
                          value={l.details || ''}
                          placeholder="Optional product details"
                          onChange={(e) => linePatch(i, { details: e.target.value })}
                        />
                      </Field>
                      {(['model_number', 'serial_number'] as const).map((k) => (
                        <Field key={k} label={k === 'model_number' ? 'Model number' : 'Serial number'}>
                          <input
                            aria-label={`Item ${i + 1} ${k.replace(/_/g, ' ')}`}
                            value={l[k] || ''}
                            onChange={(e) => linePatch(i, { [k]: e.target.value })}
                          />
                        </Field>
                      ))}
                      <Field label="Warranty (months)">
                        <NumberInput
                          aria-label={`Item ${i + 1} warranty months`}
                          type="number"
                          min="0"
                          value={l.warranty_months || 0}
                          onChange={(e) => linePatch(i, { warranty_months: Math.max(0, Number(e.target.value)) })}
                        />
                      </Field>
                    </div>
                  </details>
                </section>
              ))}
            </div>
            <button className="shop-secondary mt-3" onClick={() => patch({ lines: [...editor.lines, newLine()] })}>
              + Custom item / service
            </button>
          </div>
          {mode !== 'estimates' && !editor.one_time && (
            <div className="shop-form-grid invoice-sale-settings">
              <Field label="Sale type">
                <select
                  aria-label="Sale type"
                  disabled={!editor.lines.some((line: Line) => line.description.trim() && line.quantity > 0)}
                  value={editor.sale_type || 'cash'}
                  onChange={(e) => {
                    const type = e.target.value;
                    if (type === 'installment') openInstallments(editor.sale_type);
                    patch({ sale_type: type });
                  }}
                >
                  <option value="cash">Paid sale · Cash / UPI / Card</option>
                  <option value="bajaj">Bajaj Finance</option>
                  <option value="installment">Shop Installments</option>
                  <option value="credit">Credit sale · Pay later</option>
                </select>
              </Field>
              <Field label="Payment due date">
                <input
                  type="date"
                  value={editor.due_date || ''}
                  onChange={(e) => patch({ due_date: e.target.value })}
                />
              </Field>
            </div>
          )}
          <div className="shop-editor-bottom">
            <div className="space-y-4">
              <label className="shop-checkbox">
                <input
                  type="checkbox"
                  checked={editor.show_gst_details !== false}
                  onChange={(e) => patch({ show_gst_details: e.target.checked })}
                />
                Show GST amount details
              </label>
              <p className="text-sm">Show the GST breakdown in preview, print and PDF. The total stays the same.</p>
              <Field label="Terms">
                <input value={editor.terms || ''} onChange={(e) => patch({ terms: e.target.value })} />
              </Field>
              <Field label="Notes / delivery instructions">
                <textarea value={editor.notes || ''} onChange={(e) => patch({ notes: e.target.value })} />
              </Field>
              {mode !== 'estimates' && !editor.id && !editor.one_time && (
                <>
                  {editor.sale_type === 'bajaj' && (
                    <Field label="Bajaj finance reference / application number">
                      <input
                        value={editor.finance_reference || ''}
                        onChange={(e) => patch({ finance_reference: e.target.value })}
                      />
                    </Field>
                  )}
                  {editor.sale_type === 'installment' && (
                    <>
                      <button className="shop-secondary" onClick={() => openInstallments()}>
                        Edit installment details
                      </button>
                      <p className="text-sm">
                        {editor.installment_count || 8} monthly installments. The plan is created when this invoice is
                        saved.
                      </p>
                    </>
                  )}
                  <Field label="Payment mode">
                    <select value={editor.payment_mode} onChange={(e) => patch({ payment_mode: e.target.value })}>
                      {['Cash', 'UPI', 'Card', 'Bank transfer'].map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </Field>
                  {!['cash', 'installment'].includes(editor.sale_type) && (
                    <Field
                      label={editor.sale_type === 'bajaj' ? 'Down Payment (\u20b9)' : 'Advance received (\u20b9)'}
                      hint={
                        editor.sale_type === 'bajaj'
                          ? 'Bajaj pays the financed balance instantly. No customer credit is created.'
                          : editor.sale_type === 'installment'
                            ? 'The remaining balance is divided into monthly installments.'
                            : 'Use 0 for fully unpaid credit. The balance appears in Credit accounts.'
                      }
                    >
                      <NumberInput
                        type="number"
                        min="0"
                        step="0.01"
                        max={total}
                        value={editor.initial_payment || 0}
                        onChange={(e) => patch({ initial_payment: Number(e.target.value) })}
                      />
                    </Field>
                  )}
                </>
              )}
            </div>
            <div className="shop-total">
              <div>
                <span>Subtotal</span>
                <strong>{money(sums.subtotal)}</strong>
              </div>
              <Field label="Bill discount (₹)">
                <NumberInput
                  type="number"
                  min="0"
                  max={sums.base}
                  value={editor.discount || 0}
                  onChange={(e) => patch({ discount: Number(e.target.value) })}
                />
              </Field>
              <div>
                <span>Taxable amount after discount</span>
                <strong>{money(sums.taxable)}</strong>
              </div>
              <div>
                <span>GST</span>
                <strong>{money(sums.tax)}</strong>
              </div>
              {fileCharge > 0 && (
                <div>
                  <span>Installment file charge</span>
                  <strong>{money(fileCharge)}</strong>
                </div>
              )}
              <div className="grand">
                <span>Total</span>
                <strong>{money(total)}</strong>
              </div>
              {mode !== 'estimates' && (
                <>
                  <div>
                    <span>{editor.sale_type === 'bajaj' ? 'Down Payment' : 'Received'}</span>
                    <strong>
                      {money(
                        editor.sale_type === 'bajaj'
                          ? Number(
                              editor.id ? (editor.down_payment ?? editor.paid_amount) : editor.initial_payment || 0,
                            )
                          : received,
                      )}
                    </strong>
                  </div>
                  {editor.sale_type === 'bajaj' && (
                    <div>
                      <span>Bajaj Finance</span>
                      <strong>
                        {money(
                          total -
                            Number(
                              editor.id ? (editor.down_payment ?? editor.paid_amount) : editor.initial_payment || 0,
                            ),
                        )}
                      </strong>
                    </div>
                  )}
                  <div>
                    <span>Balance due</span>
                    <strong>{money(total - received)}</strong>
                  </div>
                </>
              )}
            </div>
          </div>
          {!editor.one_time && (
            <SendSmsOption
              includePdf
              checked={sendAfterSave}
              onChange={setSendAfterSave}
              phone={customers.find((c) => c.id === editor.customer_id)?.mobile}
              busy={busy}
            />
          )}
          {notice && (
            <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
              {notice}
            </p>
          )}
          <footer className="shop-modal-footer">
            <button className="shop-secondary" onClick={() => setEditor(null)}>
              Cancel
            </button>
            <button className="shop-secondary" disabled={busy} onClick={() => void save('preview')}>
              Preview
            </button>
            {!razorpayFirst && (
              <>
                <button className="shop-secondary" disabled={busy} onClick={() => void save('print')}>
                  Print
                </button>
                <button className="shop-secondary" disabled={busy} onClick={() => void save('pdf')}>
                  Save as PDF
                </button>
              </>
            )}
            <button className="shop-primary" disabled={busy} onClick={() => void save()}>
              {busy
                ? 'Preparing...'
                : editor.one_time
                  ? 'Preview / print only'
                  : editor.id
                    ? 'Save changes'
                    : razorpayFirst
                      ? 'Continue to Razorpay →'
                      : 'Save document'}
            </button>
          </footer>
        </DocumentEditorPage>
      )}
      {product && (
        <Modal title={product.id ? 'Edit product' : 'Add product'} onClose={() => setProduct(null)}>
          <div className="shop-form-grid">
            {productFields.map(([key, label, type]) =>
              key === 'brand' ? (
                <div key={key}>
                  <SearchSelect
                    label="Brand"
                    value={brandOptions.find((brand) => categoryKey(brand) === categoryKey(product.brand)) || ''}
                    placeholder="Select or add a brand"
                    options={brandOptions.map((brand) => ({ value: brand, label: brand }))}
                    onChange={chooseBrand}
                    onCreate={chooseBrand}
                  />
                  <small className="category-field-hint">
                    Search existing brands or type a new name. New brands are saved with the product.
                  </small>
                </div>
              ) : key === 'category' ? (
                <div key={key}>
                  <SearchSelect
                    label="Category"
                    value={
                      categoryOptions.find((category) => categoryKey(category) === categoryKey(product.category)) || ''
                    }
                    placeholder="Select or add a category"
                    options={categoryOptions.map((category) => ({ value: category, label: category }))}
                    onChange={chooseCategory}
                    onCreate={chooseCategory}
                  />
                  <small className="category-field-hint">
                    Search existing categories or type a new name. New categories are saved with the product.
                  </small>
                </div>
              ) : (
                <Field key={key} label={label}>
                  <NumberInput
                    type={type}
                    min={type === 'number' ? '0' : undefined}
                    step="0.01"
                    value={product[key]}
                    onChange={(e) =>
                      setProduct({ ...product, [key]: type === 'number' ? Number(e.target.value) : e.target.value })
                    }
                  />
                </Field>
              ),
            )}
          </div>
          <button className="shop-secondary mb-4" onClick={() => setScanner('product')}>
            Scan product barcode with camera
          </button>
          <label className="shop-checkbox">
            <input
              type="checkbox"
              checked={product.price_includes_gst !== false}
              onChange={(e) => setProduct({ ...product, price_includes_gst: e.target.checked })}
            />
            Selling price includes GST
          </label>
          <p className="my-3 text-sm">
            GST{' '}
            {money(
              documentTotals([
                {
                  quantity: 1,
                  rate: product.price,
                  discount: 0,
                  gst_rate: product.gst_rate,
                  price_includes_gst: product.price_includes_gst,
                },
              ]).tax,
            )}
            ; final selling price{' '}
            {money(
              documentTotals([
                {
                  quantity: 1,
                  rate: product.price,
                  discount: 0,
                  gst_rate: product.gst_rate,
                  price_includes_gst: product.price_includes_gst,
                },
              ]).total,
            )}
          </p>
          <Field label="Description">
            <textarea
              value={product.description}
              onChange={(e) => setProduct({ ...product, description: e.target.value })}
            />
          </Field>
          <footer className="shop-modal-footer">
            <button
              className="shop-primary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  const savedProduct = {
                    ...product,
                    brand:
                      brands.find((brand) => categoryKey(brand) === categoryKey(product.brand)) ||
                      categoryName(product.brand),
                    category:
                      categories.find((category) => categoryKey(category) === categoryKey(product.category)) ||
                      categoryName(product.category),
                  };
                  if (product.id) await documentAPI.updateProduct(product.id, savedProduct);
                  else await documentAPI.createProduct(savedProduct);
                  setProduct(null);
                  await load();
                  setNotice('Product saved.');
                })
              }
            >
              Save product
            </button>
          </footer>
        </Modal>
      )}
      {preview && (
        <Preview
          kind={preview.kind}
          id={preview.doc.id || ''}
          draft={preview.draft}
          autoAction={preview.autoAction}
          number={preview.doc.number}
          smsDraft={documentMessage(preview.draft || preview.doc, customers, preview.kind)}
          onClose={() => setPreview(null)}
        />
      )}
      {payment && (
        <ReceivePaymentDialog
          invoice={payment}
          receipt={receipt}
          onReceiptChange={setReceipt}
          history={history}
          customers={customers}
          sendSms={sendAfterPayment}
          onSendSmsChange={setSendAfterPayment}
          onClose={() => setPayment(null)}
          busy={busy}
          onSave={() =>
            void act(async () => {
              const result = await documentAPI.payInvoice(payment.id, {
                ...receipt,
                amount: Number(receipt.amount),
              });
              if (
                sendAfterPayment &&
                (payment.customer_mobile || customers.find((c) => c.id === payment.customer_id)?.mobile)
              )
                sendDocumentSms({
                  kind: 'invoices',
                  id: payment.id,
                  number: payment.number,
                  message: paymentMessage(
                    { ...payment, ...result.data },
                    result.data.payment || result.data,
                    customers,
                  ),
                });
              setPayment(null);
              await load();
              setNotice('Payment received and balance updated.');
            })
          }
        />
      )}
      {checkout && (
        <RazorpayCheckout
          data={checkout.data}
          customer={customers.find((c) => c.id === checkout.data.customer_id)}
          onBack={() => setCheckout(null)}
          onSaved={(invoice) => {
            if (sendAfterSave && customers.find((c) => c.id === invoice.customer_id)?.mobile)
              sendDocumentSms({
                kind: 'invoices',
                id: invoice.id,
                number: invoice.number,
                message: documentMessage(invoice, customers, 'invoices'),
              });
            setEditor(null);
            void load();
          }}
          onClose={() => {
            const output = checkout.output;
            setCheckout(null);
            void load();
            if (output && output !== 'preview')
              setPreview({ kind: 'invoices', doc: checkout.data, autoAction: output });
          }}
          onOpenInvoice={(invoice) => {
            setCheckout(null);
            void load();
            openEntity('invoice', invoice.id);
          }}
        />
      )}
      {installmentDraft && editor && (
        <InvoiceInstallmentPopup
          draft={installmentDraft}
          error={installmentError}
          customers={customers}
          productPrice={sums.total}
          onChange={(data) => setInstallmentDraft((draft: any) => ({ ...draft, ...data }))}
          onClose={() => {
            patch({ sale_type: installmentDraft.previousSaleType });
            setInstallmentDraft(null);
          }}
          onSave={useInstallments}
        />
      )}
      {confirm && (
        <DeleteRecordDialog
          confirm={confirm}
          onClose={() => setConfirm(null)}
          busy={busy}
          onDelete={() =>
            void act(async () => {
              if (confirm.kind === 'invoices') await documentAPI.deleteInvoice(confirm.doc.id);
              else if (confirm.kind === 'products') await documentAPI.deleteProduct(confirm.doc.id);
              else await documentAPI.deleteEstimate(confirm.doc.id);
              setConfirm(null);
              await load();
              setNotice('Record deleted.');
            })
          }
        />
      )}
      {account && (
        <KhataAccount
          account={account}
          onClose={() => setAccount(null)}
          onReceive={() => setAccountPayment(account)}
          actions={actions}
        />
      )}
      {scanner && (
        <BarcodeScanner
          onClose={() => setScanner(null)}
          onScan={(code) => {
            if (scanner === 'product') setProduct((p: any) => ({ ...p, sku: code }));
            else {
              const found = products.filter(
                (p) =>
                  String(p.sku || '')
                    .trim()
                    .toLowerCase() === code.trim().toLowerCase(),
              );
              if (found.length === 1) {
                addProduct(found[0]);
                setNotice(`Added ${found[0].name}`);
              } else {
                setFindProduct(code);
                setNotice(
                  found.length
                    ? 'Multiple products have this barcode. Choose a result.'
                    : 'Barcode not found. Search for the product or add it in Products & stock.',
                );
              }
            }
            setScanner(null);
          }}
        />
      )}
      {returnDraft && (
        <ReturnExchange
          invoice={returnDraft.invoice}
          products={products}
          onClose={() => setReturnDraft(null)}
          onSaved={async (message) => {
            await load();
            setNotice(message);
          }}
        />
      )}
      {customer && (
        <AddCustomerDialog
          customer={customer}
          onChange={setCustomer}
          onClose={() => setCustomer(null)}
          busy={busy}
          onSave={() =>
            void act(async () => {
              // Show and select the new customer at once; the full reload follows in the background.
              const r = await customerAPI.create(customer);
              setCustomers((list) => [r.data, ...list.filter((c) => c.id !== r.data.id)]);
              if (editor) patch({ customer_id: r.data.id });
              setCustomer(null);
              setNotice('Customer added.');
              void load();
            })
          }
        />
      )}
    </main>
  );
}
