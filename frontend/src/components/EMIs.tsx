import ActionMenu from './ActionMenu';
import { smartFilter } from '../services/smartSearch';
import { useFirstLoad, useRefreshKey } from '../services/liveRefresh';
import SendSmsOption from './SendSmsOption';
import { sendCustomerSms, smsToast } from '../services/sendSms';
import { CustomerMessageActions } from './CustomerMessageActions';
import { installmentMessage } from '../services/customerMessages';
import NumberInput from './NumberInput';
import { Preview } from './ShopUI';
import MarkPaid from './MarkPaid';
import { correctPayment, setPaymentStatus } from '../services/paymentActions';
import { installmentEndDate, newInstallmentDefaults } from '../services/installments';
import { useAccess } from '../services/access';
import CustomerSelector from './CustomerSelector';
import React, { useEffect, useMemo, useState } from 'react';
import { useDataStore } from '../store/index';
import { emiAPI, customerAPI, paymentAPI } from '../services/api';
import type { EMI, Payment, SubscriptionStatus } from '../types/index';
import { formatCurrency, formatDate, getStatusColor, toDate } from '../utils/index';
import { Plus, Trash2, Search, X, Pencil, CheckCircle2, Circle, AlertTriangle } from 'lucide-react';
import PaymentDialog, { type PaymentDialogState } from './PaymentDialog';
import InstallmentTimeline from './InstallmentTimeline';
import RazorpayPanel from './RazorpayPanel';
import CollectDialog, { CollectInfo, CollectMenuItems, type CollectState } from './InstallmentCollect';
import { AUTOPAY_STATUS, LIVE_AUTOPAY } from '../services/razorpay';
import { COLLECTION_FILTERS, collectionOf, matchesCollection, methodChoices } from '../services/collection';
import { buildInstallmentEvents, daysLate, lastPaid, overdueOf, receivedOn } from '../services/installmentHistory';
import type { PaymentDetails } from '../services/paymentActions';
import { EntityLink } from '../ui';

type StatusFilter = 'All' | SubscriptionStatus | 'Overdue';
type SortKey = 'newest' | 'next' | 'overdue' | 'last' | 'customer' | 'remaining';
const SORTS: Array<[SortKey, string]> = [
  ['newest', 'Newest plans first'],
  ['next', 'Next payment due'],
  ['overdue', 'Most overdue first'],
  ['last', 'Recently paid'],
  ['remaining', 'Largest balance'],
  ['customer', 'Customer A–Z'],
];

const emptyForm: Partial<EMI> = {
  city: '',
  customer_id: '',
  product_name: '',
  product_price: 0,
  file_charge: 0,
  down_payment: 0,
  emi_amount: 0,
  total_emis: 8,
  emi_date: 4,
  emi_start_date: newInstallmentDefaults().start,
  subscription_status: 'Ongoing',
  notes: '',
  collection_method: '',
};

const EMIs: React.FC = () => {
  const { staff } = useAccess();
  const canManage = !staff || ['owner', 'manager'].includes(staff.role);
  const { emis, setEMIs, customers, setCustomers, loading, setLoading } = useDataStore();
  const [busyPayment, setBusyPayment] = useState('');
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [showForm, setShowForm] = useState(false);
  const [sendAfterSave, setSendAfterSave] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<Partial<EMI>>(emptyForm);
  const [detailEMI, setDetailEMI] = useState<EMI | null>(null);
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState<PaymentDialogState | null>(null);
  const [collect, setCollect] = useState<CollectState | null>(null);
  const [detailTab, setDetailTab] = useState<'schedule' | 'history'>('schedule');
  const [sortBy, setSortBy] = useState<SortKey>('newest');
  const [collectionFilter, setCollectionFilter] = useState('');
  const [savingMethod, setSavingMethod] = useState(false);

  const refresh = useRefreshKey(),
    firstLoad = useFirstLoad();
  useEffect(() => {
    fetchData();
  }, [refresh]);

  const fetchData = async () => {
    try {
      if (firstLoad.first) setLoading(true);
      const [emisRes, customersRes, paymentsRes] = await Promise.all([
        emiAPI.getAll(),
        customerAPI.getAll(),
        paymentAPI.getAll(),
      ]);
      setEMIs(emisRes.data);
      setCustomers(customersRes.data);
      setPayments(paymentsRes.data);
    } catch (error) {
      console.error('Failed to fetch EMIs:', error);
    } finally {
      firstLoad.done();
      setLoading(false);
    }
  };

  const paymentsByEmi = useMemo(() => {
    const map = new Map<string, Payment[]>();
    for (const p of payments) {
      const list = map.get(p.emi_id) || [];
      list.push(p);
      map.set(p.emi_id, list);
    }
    map.forEach((list) => list.sort((a, b) => a.payment_number - b.payment_number));
    return map;
  }, [payments]);

  const getProgress = (emi: EMI) => {
    const list = paymentsByEmi.get(emi.id) || [];
    const paid = list.filter((p) => p.status === 'Done');
    const last = lastPaid(list);
    const totalPaid = paid.reduce((sum, p) => sum + (p.amount || 0), 0);
    const remaining = list.filter((p) => p.status === 'Remaining').reduce((sum, p) => sum + (p.amount || 0), 0);
    return {
      paidCount: paid.length,
      total: list.length || emi.total_emis,
      totalPaid,
      remaining,
      next: list.find((p) => p.status === 'Remaining')?.payment_date,
      last,
      overdue: overdueOf(list),
      end:
        list[list.length - 1]?.payment_date ||
        installmentEndDate(emi.emi_start_date, Number(emi.total_emis), Number(emi.emi_date)),
    };
  };

  const overdueCount = useMemo(
    () => emis.filter((emi) => overdueOf(paymentsByEmi.get(emi.id) || []).count > 0).length,
    [emis, paymentsByEmi],
  );

  const collectionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const emi of emis)
      for (const [key] of COLLECTION_FILTERS)
        if (key && matchesCollection(collectionOf(emi, paymentsByEmi.get(emi.id)), key))
          counts.set(key, (counts.get(key) || 0) + 1);
    return counts;
  }, [emis, paymentsByEmi]);

  const filtered = useMemo(() => {
    const matches = smartFilter(
      emis.filter(
        (emi) =>
          (statusFilter === 'All'
            ? true
            : statusFilter === 'Overdue'
              ? overdueOf(paymentsByEmi.get(emi.id) || []).count > 0
              : emi.subscription_status === statusFilter) &&
          matchesCollection(collectionOf(emi, paymentsByEmi.get(emi.id)), collectionFilter),
      ),
      searchTerm,
      (emi) => {
        const customer = customers.find((c) => c.id === emi.customer_id);
        return [
          emi.customer_name,
          emi.product_name,
          emi.subscription_id,
          emi.plan_id,
          customer?.mobile,
          customer?.address,
          emi.city,
          emi.notes,
        ]
          .filter(Boolean)
          .join(' ');
      },
    );
    if (sortBy === 'newest') return matches;
    const info = new Map(matches.map((emi) => [emi.id, getProgress(emi)]));
    const time = (v: any) => toDate(v)?.getTime() ?? Infinity;
    return matches.slice().sort((a, b) => {
      const x = info.get(a.id)!,
        y = info.get(b.id)!;
      if (sortBy === 'next') return time(x.next) - time(y.next);
      if (sortBy === 'overdue') return y.overdue.days - x.overdue.days || y.overdue.amount - x.overdue.amount;
      if (sortBy === 'last') return (y.last ? receivedOn(y.last) : '').localeCompare(x.last ? receivedOn(x.last) : '');
      if (sortBy === 'remaining') return y.remaining - x.remaining;
      return String(a.customer_name).localeCompare(String(b.customer_name));
    });
  }, [emis, customers, searchTerm, statusFilter, sortBy, paymentsByEmi, collectionFilter]);

  const events = useMemo(() => buildInstallmentEvents(emis, payments), [emis, payments]);

  const openCreate = () => {
    setSendAfterSave(true);
    setFormData({ ...emptyForm, emi_start_date: newInstallmentDefaults().start });
    setEditingId(null);
    setShowForm(true);
    setDetailEMI(null);
  };

  const openEdit = (emi: EMI) => {
    setSendAfterSave(true);
    setFormData({
      customer_id: emi.customer_id,
      city: emi.city || '',
      product_name: emi.product_name,
      product_price: emi.product_price,
      file_charge: emi.file_charge,
      down_payment: emi.down_payment,
      emi_amount: emi.emi_amount,
      total_emis: emi.total_emis,
      emi_date: emi.emi_date,
      emi_start_date: emi.emi_start_date,
      subscription_status: emi.subscription_status,
      notes: emi.notes || '',
      collection_method: emi.collection_method || '',
    });
    setEditingId(emi.id);
    setShowForm(true);
    setDetailEMI(null);
  };

  const computedTotal = Number(formData.product_price || 0) + Number(formData.file_charge || 0);
  const computedAmount = computedTotal - Number(formData.down_payment || 0);
  const computedEmiAmount =
    formData.total_emis && computedAmount > 0
      ? Math.round((computedAmount / Number(formData.total_emis)) * 100) / 100
      : 0;

  const handleSave = async () => {
    const emiAmount = editingId ? Number(formData.emi_amount || 0) : computedEmiAmount;
    if (!formData.customer_id || !formData.product_name || !emiAmount || !formData.total_emis) {
      alert('Please fill: Customer, Product Name, EMI Amount and Total EMIs');
      return;
    }
    try {
      setSaving(true);
      const customer = customers.find((c) => c.id === formData.customer_id);
      const payload = {
        ...formData,
        emi_amount: emiAmount,
        customer_name: customer?.name || '',
        amount: computedAmount,
      };
      const saved = editingId ? await emiAPI.update(editingId, payload) : await emiAPI.create(payload);
      if (sendAfterSave && customer?.mobile)
        void paymentAPI
          .getByEMI(saved.data.id)
          .then((result) => sendCustomerSms(installmentMessage(saved.data, result.data, undefined, customer)))
          .catch(() => smsToast('Plan saved, but its SMS could not be prepared. Send it from the plan menu.', true));
      setShowForm(false);
      setFormData(emptyForm);
      setEditingId(null);
      await fetchData();
    } catch (error) {
      console.error('Failed to save EMI:', error);
      alert('Failed to save EMI');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const plan = emis.find((emi) => emi.id === id);
    if (
      !confirm(
        plan?.invoice_id
          ? 'Delete this installment plan and schedule? The invoice and received payment receipts will be kept. Its unpaid balance moves to Credit accounts.'
          : 'Delete this EMI and all its payment records?',
      )
    )
      return;
    try {
      await emiAPI.delete(id);
      setDetailEMI(null);
      await fetchData();
    } catch (error) {
      console.error('Failed to delete EMI:', error);
      alert((error as any).response?.data?.error || 'Failed to delete installment plan');
    }
  };

  // Quick actions show an alert on failure; the payment dialog shows its own error instead.
  const togglePayment = async (payment: Payment, mode = '', details: PaymentDetails = {}, fromDialog = false) => {
    const newStatus = payment.status === 'Done' ? 'Remaining' : 'Done';
    const autopay = emis.find((e) => e.id === payment.emi_id)?.razorpay;
    if (
      newStatus === 'Done' &&
      mode !== 'Mandate' &&
      autopay?.subscription_id &&
      LIVE_AUTOPAY.includes(autopay.status || '') &&
      !confirm(
        'This plan is on Razorpay AutoPay. Razorpay will still charge the customer for its next installment unless you pause or cancel AutoPay. Record this payment anyway?',
      )
    )
      return;
    setBusyPayment(payment.id);
    try {
      const emiStatus = await setPaymentStatus(payment, newStatus, mode, payments, emis, details);
      setPayments((prev) => prev.map((p) => (p.id === payment.id ? { ...p, status: newStatus, mode } : p)));
      if (emiStatus) setEMIs(emis.map((e) => (e.id === payment.emi_id ? { ...e, subscription_status: emiStatus } : e)));
      if (newStatus === 'Done') setReceiptId(payment.id);
      void fetchData(); // Picks up who recorded it and the new history entry.
    } catch (error) {
      if (fromDialog) throw error;
      alert((error as any).response?.data?.error || 'Could not update payment');
      await fetchData();
    } finally {
      setBusyPayment('');
    }
  };

  const submitDialog = async (mode: string, details: PaymentDetails) => {
    if (!dialog) return;
    if (dialog.kind === 'edit') {
      await correctPayment(dialog.payment, mode, details);
      await fetchData();
    } else await togglePayment(dialog.payment, mode, details, true);
  };

  const inputCls = 'px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 w-full';
  const labelCls = 'block text-xs font-medium text-gray-500 mb-1';

  return (
    <div className="flex-1 overflow-auto">
      {receiptId && (
        <Preview kind="payments" id={receiptId} number="Payment receipt" onClose={() => setReceiptId(null)} />
      )}
      {dialog && (
        <PaymentDialog
          state={dialog}
          plan={emis.find((e) => e.id === dialog.payment.emi_id)}
          onClose={() => setDialog(null)}
          onSubmit={submitDialog}
        />
      )}
      {collect &&
        (() => {
          const plan = emis.find((e) => e.id === collect.payment.emi_id);
          return (
            <CollectDialog
              state={collect}
              payment={payments.find((p) => p.id === collect.payment.id)}
              plan={plan}
              customer={customers.find((c) => c.id === plan?.customer_id)}
              onClose={() => setCollect(null)}
              onChanged={fetchData}
            />
          );
        })()}
      <div className="p-8">
        <div className="shop-page-header">
          <div>
            <h1>Installment plans</h1>
            <p>Every plan with its schedule, AutoPay state and what is still owed.</p>
          </div>
          <button
            disabled={!canManage}
            onClick={openCreate}
            className="shop-primary"
          >
            <Plus size={20} />
            <span>New plan</span>
          </button>
        </div>

        {/* Search + filters */}
        <div className="list-filters flex flex-col md:flex-row gap-4 mb-6">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-3 text-gray-400" size={20} />
            <input
              type="text"
              placeholder="Search customer, mobile, city, address, product or subscription ID..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="list-chips flex flex-wrap gap-2">
            {(['All', 'Overdue', 'Ongoing', 'Completed', 'Defaulted'] as StatusFilter[]).map((s) => (
              <button
                key={s}
                aria-pressed={statusFilter === s}
                onClick={() => setStatusFilter(s)}
                className={`px-4 py-2 rounded-lg font-medium text-sm transition ${
                  statusFilter === s ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 border hover:bg-gray-50'
                }`}
              >
                {s}
                {s === 'Overdue'
                  ? ` (${overdueCount})`
                  : s !== 'All' && ` (${emis.filter((e) => e.subscription_status === s).length})`}
              </button>
            ))}
          </div>
          <div className="list-sorts flex flex-wrap gap-2">
            <select
              aria-label="Filter by payment method"
              value={collectionFilter}
              onChange={(e) => setCollectionFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border bg-white text-sm"
            >
              {COLLECTION_FILTERS.filter(([key]) => !key || collectionCounts.get(key) || key === collectionFilter).map(
                ([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                    {key ? ` (${collectionCounts.get(key) || 0})` : ''}
                  </option>
                ),
              )}
            </select>
            <select
              aria-label="Sort plans"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className="px-3 py-2 rounded-lg border bg-white text-sm"
            >
              {SORTS.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* EMI form */}
        {showForm && (
          <div data-editing="true" className="bg-white rounded-lg shadow p-6 mb-6">
            <div className="flex justify-between items-center mb-4">
              <h2 className="text-xl font-bold">{editingId ? 'Edit installment plan' : 'New installment plan'}</h2>
              <button onClick={() => setShowForm(false)} className="text-gray-400 hover:text-gray-600">
                <X size={20} />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <CustomerSelector
                  customers={customers}
                  value={formData.customer_id || ''}
                  disabled={!!editingId}
                  placeholder="Select customer"
                  onChange={(id) => {
                    const customer = customers.find((c) => c.id === id);
                    setFormData({ ...formData, customer_id: id, city: customer?.city || customer?.address || '' });
                  }}
                />
              </div>
              <div>
                <label className={labelCls}>City / village</label>
                <input
                  aria-label="City / village"
                  type="text"
                  value={formData.city || ''}
                  readOnly
                  placeholder="From customer details"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Product Name *</label>
                <input
                  type="text"
                  value={formData.product_name || ''}
                  onChange={(e) => setFormData({ ...formData, product_name: e.target.value })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Product Price</label>
                <NumberInput
                  type="number"
                  value={formData.product_price || ''}
                  onChange={(e) => setFormData({ ...formData, product_price: Number(e.target.value) })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>File Charge</label>
                <NumberInput
                  type="number"
                  value={formData.file_charge || ''}
                  onChange={(e) => setFormData({ ...formData, file_charge: Number(e.target.value) })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Total (auto)</label>
                <input
                  type="text"
                  value={formatCurrency(computedTotal)}
                  disabled
                  className={`${inputCls} bg-gray-50`}
                />
              </div>
              <div>
                <label className={labelCls}>Down Payment</label>
                <NumberInput
                  type="number"
                  value={formData.down_payment || ''}
                  onChange={(e) => setFormData({ ...formData, down_payment: Number(e.target.value) })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Financed Amount (auto)</label>
                <input
                  type="text"
                  value={formatCurrency(computedAmount)}
                  disabled
                  className={`${inputCls} bg-gray-50`}
                />
              </div>
              <div>
                <label className={labelCls}>EMI Amount {editingId ? '*' : '(auto)'}</label>
                <NumberInput
                  type="number"
                  value={editingId ? formData.emi_amount || '' : computedEmiAmount || ''}
                  disabled={!editingId}
                  onChange={(e) => setFormData({ ...formData, emi_amount: Number(e.target.value) })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Total EMIs *</label>
                <NumberInput
                  type="number"
                  value={formData.total_emis || ''}
                  onChange={(e) => setFormData({ ...formData, total_emis: Number(e.target.value) })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>EMI Day of Month (1-31)</label>
                <NumberInput
                  type="number"
                  min={1}
                  max={31}
                  value={formData.emi_date || ''}
                  onChange={(e) => setFormData({ ...formData, emi_date: Number(e.target.value) })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>EMI Start Date</label>
                <input
                  type="date"
                  value={formData.emi_start_date || ''}
                  onChange={(e) => setFormData({ ...formData, emi_start_date: e.target.value })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>EMI End Date (auto)</label>
                <input
                  type="date"
                  readOnly
                  value={installmentEndDate(
                    formData.emi_start_date || '',
                    Number(formData.total_emis),
                    Number(formData.emi_date),
                  )}
                  className={inputCls}
                />
              </div>
              {editingId && (
                <>
                  {' '}
                  <div>
                    <label className={labelCls}>Status</label>
                    <select
                      value={formData.subscription_status || 'Ongoing'}
                      onChange={(e) =>
                        setFormData({ ...formData, subscription_status: e.target.value as SubscriptionStatus })
                      }
                      className={inputCls}
                    >
                      <option value="Ongoing">Ongoing</option>
                      <option value="Completed">Completed</option>
                      <option value="Defaulted">Defaulted</option>
                    </select>
                  </div>
                </>
              )}
              <div>
                <label className={labelCls}>How the customer pays</label>
                <select
                  aria-label="How the customer pays"
                  value={formData.collection_method || ''}
                  onChange={(e) => setFormData({ ...formData, collection_method: e.target.value })}
                  className={inputCls}
                >
                  <option value="">Not set</option>
                  {methodChoices(formData.collection_method).map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <label className={labelCls}>Notes (guarantor, cheque details, anything to remember)</label>
                <textarea
                  aria-label="Plan notes"
                  maxLength={500}
                  rows={2}
                  value={formData.notes || ''}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  className={inputCls}
                />
              </div>
            </div>
            <SendSmsOption
              checked={sendAfterSave}
              onChange={setSendAfterSave}
              phone={customers.find((c) => c.id === formData.customer_id)?.mobile}
              busy={saving}
            />
            <div className="flex space-x-3 mt-6">
              <button
                onClick={handleSave}
                disabled={saving}
                className="shop-primary"
              >
                {saving ? 'Saving...' : editingId ? 'Update plan' : 'Create plan'}
              </button>
              <button
                onClick={() => setShowForm(false)}
                className="bg-gray-400 text-white px-6 py-2 rounded-lg hover:bg-gray-500"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* EMIs table */}
        <div className="bg-white rounded-lg shadow overflow-hidden">
          {loading ? (
            <p className="p-6 text-center text-gray-500">Loading...</p>
          ) : filtered.length === 0 ? (
            <p className="p-6 text-center text-gray-500">No installment plans found</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="ui-table phone-plans w-full text-sm">
                <thead className="bg-gray-50 border-b">
                  <tr>
                    {[
                      'Customer',
                      'City / village',
                      'Product',
                      'Total',
                      'Down Pmt',
                      'EMI',
                      'Progress',
                      'Paid',
                      'Remaining',
                      'Next payment',
                      'Last payment',
                      'Period',
                      'Pays by',
                      'Status',
                      '',
                    ].map((h) => (
                      <th key={h} className="px-4 py-3 text-left font-medium text-gray-700 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filtered.map((emi) => {
                    const prog = getProgress(emi);
                    return (
                      <tr
                        key={emi.id}
                        className={`hover:bg-gray-50 cursor-pointer ${prog.overdue.count ? 'bg-red-50/40' : ''}`}
                        onClick={() => {
                          setDetailTab('schedule');
                          setDetailEMI(emi);
                        }}
                      >
                        <td className="px-4 py-3 font-medium whitespace-nowrap">
                          <EntityLink kind="customer" id={emi.customer_id}>
                            {emi.customer_name}
                          </EntityLink>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">{emi.city || '-'}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{emi.product_name}</td>
                        <td className="px-4 py-3">
                          {formatCurrency(emi.total ?? emi.product_price + emi.file_charge)}
                        </td>
                        <td className="px-4 py-3">{formatCurrency(emi.down_payment)}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {formatCurrency(emi.emi_amount)} × {emi.total_emis}
                        </td>
                        <td className="px-4 py-3 min-w-[120px]">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 bg-gray-200 rounded-full h-2">
                              <div
                                className="bg-green-500 h-2 rounded-full"
                                style={{ width: `${prog.total ? (prog.paidCount / prog.total) * 100 : 0}%` }}
                              />
                            </div>
                            <span className="text-xs text-gray-600 whitespace-nowrap">
                              {prog.paidCount}/{prog.total}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-green-700 font-medium">{formatCurrency(prog.totalPaid)}</td>
                        <td className="px-4 py-3 text-red-600 font-medium">{formatCurrency(prog.remaining)}</td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {prog.next ? formatDate(prog.next) : 'Fully paid'}
                          {prog.overdue.count > 0 && (
                            <span
                              data-overdue-badge
                              className="block text-xs font-medium text-red-600"
                              title={`${formatCurrency(prog.overdue.amount)} overdue`}
                            >
                              {prog.overdue.count} overdue · {prog.overdue.days}d late
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap" data-last-payment>
                          {prog.last ? (
                            <>
                              {formatDate(receivedOn(prog.last))}
                              <span className="block text-xs text-gray-500">
                                EMI {prog.last.payment_number}
                                {prog.last.mode ? ` · ${prog.last.mode}` : ''}
                                {prog.last.received_by ? ` · ${prog.last.received_by}` : ''}
                              </span>
                            </>
                          ) : (
                            <span className="text-gray-400">None yet</span>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-xs">
                          {formatDate(emi.emi_start_date)}
                          <span className="block text-gray-500">to {prog.end ? formatDate(prog.end) : '-'}</span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap" data-collection>
                          {(() => {
                            const c = collectionOf(emi, paymentsByEmi.get(emi.id));
                            return (
                              <span
                                title={c.source === 'payments' ? 'Guessed from paid installments' : undefined}
                                className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.tone} ${c.source === 'payments' ? 'opacity-75 italic' : ''}`}
                              >
                                {c.label}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            data-status={emi.subscription_status}
                            className={`px-3 py-1 rounded-full text-xs font-medium ${getStatusColor(emi.subscription_status)}`}
                          >
                            {emi.subscription_status}
                          </span>
                          {emi.razorpay?.subscription_id && (
                            <span
                              data-autopay-badge
                              title={`Razorpay AutoPay: ${AUTOPAY_STATUS[emi.razorpay.status || '']?.label || emi.razorpay.status}`}
                              className={`mt-1 block w-fit rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                emi.razorpay.attention ? 'bg-red-100 text-red-800' : 'bg-sky-100 text-sky-800'
                              }`}
                            >
                              AutoPay{emi.razorpay.attention ? ' ⚠' : ''}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                          <ActionMenu label={`plan for ${emi.customer_name}`}>
                            <button
                              onClick={() => {
                                setDetailTab('schedule');
                                setDetailEMI(emi);
                              }}
                            >
                              Open plan
                            </button>
                            <button disabled={!canManage || !!emi.invoice_id} onClick={() => openEdit(emi)}>
                              <Pencil size={16} /> Edit plan
                            </button>
                            <button
                              className="danger"
                              disabled={!!staff && staff.role !== 'owner'}
                              onClick={() => handleDelete(emi.id)}
                            >
                              <Trash2 size={16} /> Delete plan
                            </button>
                          </ActionMenu>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <p className="mt-4 text-sm text-gray-600">
          Showing {filtered.length} of {emis.length} EMIs — click a row for full details & payment tracking
        </p>

        {/* Detail modal */}
        {detailEMI &&
          (() => {
            const emi = emis.find((e) => e.id === detailEMI.id) || detailEMI;
            const list = paymentsByEmi.get(emi.id) || [];
            const prog = getProgress(emi);
            const customer = customers.find((c) => c.id === emi.customer_id);
            const planEvents = events.filter((e) => e.plan?.id === emi.id);
            return (
              <div
                className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
                onClick={() => setDetailEMI(null)}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Installment plan details"
                  className="bg-white rounded-xl shadow-2xl max-w-3xl w-full max-h-[90vh] overflow-auto"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="p-6 border-b flex justify-between items-start">
                    <div>
                      <h2 className="text-2xl font-bold">{emi.customer_name}</h2>
                      <p className="text-gray-500">
                        {emi.product_name} • {customer?.mobile}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-medium ${getStatusColor(emi.subscription_status)}`}
                      >
                        {emi.subscription_status}
                      </span>
                      <button
                        aria-label="Close installment details"
                        onClick={() => setDetailEMI(null)}
                        className="text-gray-400 hover:text-gray-600"
                      >
                        <X size={22} />
                      </button>
                    </div>
                  </div>

                  <div className="p-6 grid grid-cols-2 md:grid-cols-4 gap-4 text-sm border-b">
                    {[
                      ['Product Price', formatCurrency(emi.product_price)],
                      ['File Charge', formatCurrency(emi.file_charge)],
                      ['Total', formatCurrency(emi.total ?? emi.product_price + emi.file_charge)],
                      ['Down Payment', formatCurrency(emi.down_payment)],
                      ['Financed Amount', formatCurrency(emi.amount)],
                      ['EMI Amount', `${formatCurrency(emi.emi_amount)} × ${emi.total_emis}`],
                      ['EMI Day', emi.emi_date ? `${emi.emi_date} of every month` : '-'],
                      ['Start Date', formatDate(emi.emi_start_date)],
                      ['End Date', getProgress(emi).end ? formatDate(getProgress(emi).end!) : '-'],
                      ['Created', `${formatDate(emi.created_at)}${emi.created_by ? ` by ${emi.created_by}` : ''}`],
                      [
                        'Last payment',
                        prog.last
                          ? `${formatDate(receivedOn(prog.last))} · EMI ${prog.last.payment_number}${prog.last.received_by ? ` · ${prog.last.received_by}` : ''}`
                          : 'None yet',
                      ],
                      ['City / village', emi.city || '-'],
                      ['Address', customer?.address || '-'],
                    ].map(([label, value]) => (
                      <div key={label as string}>
                        <p className="text-xs text-gray-500">{label}</p>
                        <p className="font-medium break-words">{value}</p>
                      </div>
                    ))}
                    <div className="col-span-2">
                      <p className="text-xs text-gray-500">How the customer pays</p>
                      {emi.razorpay?.subscription_id ? (
                        <p className="font-medium">{collectionOf(emi, list).label}</p>
                      ) : (
                        <select
                          aria-label="How the customer pays"
                          disabled={!canManage || savingMethod}
                          value={emi.collection_method || ''}
                          onChange={async (e) => {
                            setSavingMethod(true);
                            try {
                              await emiAPI.update(emi.id, { collection_method: e.target.value } as Partial<EMI>);
                              await fetchData();
                            } catch (error) {
                              alert((error as any).response?.data?.error || 'Could not save');
                            } finally {
                              setSavingMethod(false);
                            }
                          }}
                          className="mt-0.5 rounded border px-2 py-1 text-sm"
                        >
                          <option value="">
                            Not set
                            {collectionOf(emi, list).source === 'payments'
                              ? ` (looks like ${collectionOf(emi, list).label})`
                              : ''}
                          </option>
                          {methodChoices(emi.collection_method).map((m) => (
                            <option key={m}>{m}</option>
                          ))}
                        </select>
                      )}
                    </div>
                    <PlanNotes plan={emi} editable={canManage} onSaved={fetchData} />
                  </div>
                  {prog.overdue.count > 0 && (
                    <p
                      role="status"
                      className="mx-6 mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
                    >
                      <AlertTriangle size={16} /> {prog.overdue.count} installment{prog.overdue.count > 1 ? 's' : ''}{' '}
                      overdue · {formatCurrency(prog.overdue.amount)} · oldest {prog.overdue.days} days late
                    </p>
                  )}
                  <RazorpayPanel plan={emi} customer={customer} onChanged={fetchData} />

                  <div className="p-6">
                    <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
                      <div className="flex items-center gap-3">
                        <div
                          role="tablist"
                          aria-label="Plan sections"
                          className="flex rounded-lg border overflow-hidden"
                        >
                          {(
                            [
                              ['schedule', `Installments (${prog.paidCount}/${prog.total})`],
                              ['history', `History (${planEvents.length})`],
                            ] as const
                          ).map(([key, label]) => (
                            <button
                              key={key}
                              role="tab"
                              aria-selected={detailTab === key}
                              onClick={() => setDetailTab(key)}
                              className={`px-3 py-1.5 text-sm font-semibold ${
                                detailTab === key ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'
                              }`}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                        <ActionMenu label="installment plan">
                          <CustomerMessageActions
                            message={installmentMessage(emi, payments, undefined, customer)}
                            label="SMS plan details"
                            document={
                              emi.invoice_id
                                ? { kind: 'invoices', id: emi.invoice_id, number: emi.product_name }
                                : undefined
                            }
                          />
                          <button disabled={!canManage || !!emi.invoice_id} onClick={() => openEdit(emi)}>
                            <Pencil size={16} /> Edit EMI
                          </button>
                          <button
                            className="danger"
                            aria-label="Delete installment plan"
                            disabled={!!staff && staff.role !== 'owner'}
                            onClick={() => handleDelete(emi.id)}
                          >
                            <Trash2 size={16} /> Delete
                          </button>
                        </ActionMenu>
                      </div>
                      <div className="text-sm">
                        <span className="text-green-700 font-semibold">{formatCurrency(prog.totalPaid)} paid</span>
                        <span className="text-gray-400 mx-2">•</span>
                        <span className="text-red-600 font-semibold">{formatCurrency(prog.remaining)} remaining</span>
                      </div>
                    </div>
                    {detailTab === 'history' ? (
                      <InstallmentTimeline events={planEvents} empty="No history for this plan yet." />
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {list.map((p) => (
                          <div
                            key={p.id}
                            data-installment-card={p.payment_number}
                            className={`w-full flex items-center justify-between gap-2 px-3 py-3 rounded-lg border text-left transition ${
                              p.status === 'Done'
                                ? 'bg-green-50 border-green-300 hover:bg-green-100'
                                : 'bg-white border-gray-200 hover:bg-red-50'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {p.status === 'Done' ? (
                                <CheckCircle2 size={20} className="text-green-600" />
                              ) : (
                                <Circle size={20} className="text-gray-300" />
                              )}
                              <div>
                                <p className="font-medium text-sm">EMI {p.payment_number}</p>
                                <p className="text-xs text-gray-500">Due {formatDate(p.payment_date)}</p>
                                {p.status === 'Done' ? (
                                  <p className="text-xs text-green-700" data-paid-info>
                                    Paid {formatDate(receivedOn(p))}
                                    {p.mode ? ` · ${p.mode}` : ''}
                                    {p.received_by ? ` · by ${p.received_by}` : ''}
                                  </p>
                                ) : (
                                  daysLate(p) > 0 && (
                                    <p className="text-xs font-medium text-red-600">{daysLate(p)} days late</p>
                                  )
                                )}
                                {p.status === 'Done' && (p.reference_id || p.notes) && (
                                  <p
                                    className="text-xs text-gray-500 truncate"
                                    title={[p.reference_id, p.notes].filter(Boolean).join(' · ')}
                                  >
                                    {[p.reference_id && `Ref ${p.reference_id}`, p.notes].filter(Boolean).join(' · ')}
                                  </p>
                                )}
                                <CollectInfo payment={p} />
                              </div>
                            </div>
                            <div className="text-right ml-auto shrink-0">
                              <p className="font-semibold text-sm">{formatCurrency(p.amount)}</p>
                              <p
                                className={`text-xs font-medium ${p.status === 'Done' ? 'text-green-600' : 'text-red-500'}`}
                              >
                                {p.status}
                              </p>
                            </div>
                            <ActionMenu label={`EMI ${p.payment_number}`}>
                              <CustomerMessageActions
                                message={installmentMessage(emi, payments, p, customer)}
                                label={p.status === 'Done' ? 'SMS receipt' : 'SMS reminder'}
                                document={
                                  p.status === 'Done'
                                    ? { kind: 'payments', id: p.id, number: `EMI-${p.payment_number}-receipt` }
                                    : undefined
                                }
                              />
                              {p.status === 'Done' ? (
                                <>
                                  <button className="shop-secondary" onClick={() => setReceiptId(p.id)}>
                                    View / Print receipt
                                  </button>
                                  <button
                                    className="shop-secondary"
                                    disabled={busyPayment === p.id}
                                    onClick={() => setDialog({ kind: 'edit', payment: p })}
                                  >
                                    <Pencil size={16} /> Correct date / mode / reference
                                  </button>
                                  <button
                                    className="shop-secondary"
                                    disabled={busyPayment === p.id}
                                    onClick={() => setDialog({ kind: 'undo', payment: p })}
                                  >
                                    Undo payment…
                                  </button>
                                </>
                              ) : (
                                <MarkPaid
                                  busy={busyPayment === p.id}
                                  onPick={(mode) => togglePayment(p, mode)}
                                  onDetails={() => setDialog({ kind: 'pay', payment: p })}
                                />
                              )}
                              <CollectMenuItems payment={p} onOpen={setCollect} />
                            </ActionMenu>
                          </div>
                        ))}
                      </div>
                    )}
                    <p className="text-xs text-gray-400 mt-3">
                      {detailTab === 'history'
                        ? 'Every payment received, undone or corrected on this plan, and every change to it, with who did it.'
                        : "Use an installment's three-dot menu for payments, reminders and receipts. Plan actions are beside the tabs."}
                    </p>
                  </div>
                </div>
              </div>
            );
          })()}
      </div>
    </div>
  );
};

/** A plan's notes, shown and edited in place in the plan details. */
function PlanNotes({ plan, editable, onSaved }: { plan: EMI; editable: boolean; onSaved: () => Promise<void> | void }) {
  const [text, setText] = useState(plan.notes || '');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    setSaving(true);
    setError('');
    try {
      await emiAPI.update(plan.id, { notes: text } as Partial<EMI>);
      await onSaved();
      setEditing(false);
    } catch (e) {
      setError((e as any).response?.data?.error || 'Could not save the notes');
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="col-span-2 md:col-span-4">
      <p className="text-xs text-gray-500">Notes</p>
      {editing ? (
        <>
          <textarea
            aria-label="Plan notes"
            maxLength={500}
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Guarantor, cheque details, anything to remember"
            className="mt-1 w-full rounded border px-2 py-1 text-sm"
          />
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="mt-1 flex gap-2">
            <button
              className="shop-primary"
              disabled={saving || text === (plan.notes || '')}
              onClick={() => void save()}
            >
              {saving ? 'Saving…' : 'Save notes'}
            </button>
            <button className="shop-secondary" disabled={saving} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="flex items-start gap-2">
          <p className={`whitespace-pre-wrap ${plan.notes ? 'font-medium' : 'text-gray-400'}`}>
            {plan.notes || 'No notes yet.'}
          </p>
          {editable && (
            <button
              className="shop-secondary shrink-0"
              onClick={() => {
                setText(plan.notes || '');
                setEditing(true);
              }}
              aria-label="Edit plan notes"
            >
              <Pencil size={14} /> {plan.notes ? 'Edit' : 'Add notes'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default EMIs;
