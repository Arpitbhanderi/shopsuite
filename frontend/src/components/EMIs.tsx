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
import { setPaymentStatus } from '../services/paymentActions';
import { installmentEndDate, newInstallmentDefaults } from '../services/installments';
import { useAccess } from '../services/access';
import CustomerSelector from './CustomerSelector';
import React, { useEffect, useMemo, useState } from 'react';
import { useDataStore } from '../store/index';
import { emiAPI, customerAPI, paymentAPI } from '../services/api';
import type { EMI, Payment, SubscriptionStatus } from '../types/index';
import { formatCurrency, formatDate, getStatusColor } from '../utils/index';
import { Plus, Trash2, Search, X, Pencil, CheckCircle2, Circle } from 'lucide-react';

type StatusFilter = 'All' | SubscriptionStatus;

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
  subscription_id: '',
  plan_id: '',
  subscription_status: 'Ongoing',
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
    const totalPaid = paid.reduce((sum, p) => sum + (p.amount || 0), 0);
    const remaining = list.filter((p) => p.status === 'Remaining').reduce((sum, p) => sum + (p.amount || 0), 0);
    return {
      paidCount: paid.length,
      total: list.length || emi.total_emis,
      totalPaid,
      remaining,
      next: list.find((p) => p.status === 'Remaining')?.payment_date,
      end:
        list[list.length - 1]?.payment_date ||
        installmentEndDate(emi.emi_start_date, Number(emi.total_emis), Number(emi.emi_date)),
    };
  };

  const filtered = useMemo(() => {
    return smartFilter(
      emis.filter((emi) => statusFilter === 'All' || emi.subscription_status === statusFilter),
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
        ]
          .filter(Boolean)
          .join(' ');
      },
    );
  }, [emis, customers, searchTerm, statusFilter]);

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
      subscription_id: emi.subscription_id,
      plan_id: emi.plan_id,
      subscription_status: emi.subscription_status,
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

  const togglePayment = async (payment: Payment, mode = '') => {
    const newStatus = payment.status === 'Done' ? 'Remaining' : 'Done';
    setBusyPayment(payment.id);
    try {
      const emiStatus = await setPaymentStatus(payment, newStatus, mode, payments, emis);
      setPayments((prev) => prev.map((p) => (p.id === payment.id ? { ...p, status: newStatus, mode } : p)));
      if (emiStatus) setEMIs(emis.map((e) => (e.id === payment.emi_id ? { ...e, subscription_status: emiStatus } : e)));
      if (newStatus === 'Done') setReceiptId(payment.id);
    } catch (error) {
      alert((error as any).response?.data?.error || 'Could not update payment');
      await fetchData();
    } finally {
      setBusyPayment('');
    }
  };

  const inputCls = 'px-3 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 w-full';
  const labelCls = 'block text-xs font-medium text-gray-500 mb-1';

  return (
    <div className="flex-1 overflow-auto">
      {receiptId && (
        <Preview kind="payments" id={receiptId} number="Payment receipt" onClose={() => setReceiptId(null)} />
      )}
      <div className="p-8">
        <div className="flex justify-between items-center mb-6">
          <h1 className="text-4xl font-bold text-gray-900">Installment plans</h1>
          <button
            disabled={!canManage}
            onClick={openCreate}
            className="bg-blue-600 text-white px-4 py-2 rounded-lg flex items-center space-x-2 hover:bg-blue-700"
          >
            <Plus size={20} />
            <span>New plan</span>
          </button>
        </div>

        {/* Search + filters */}
        <div className="flex flex-col md:flex-row gap-4 mb-6">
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
          <div className="flex space-x-2">
            {(['All', 'Ongoing', 'Completed', 'Defaulted'] as StatusFilter[]).map((s) => (
              <button
                key={s}
                onClick={() => setStatusFilter(s)}
                className={`px-4 py-2 rounded-lg font-medium text-sm transition ${
                  statusFilter === s ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 border hover:bg-gray-50'
                }`}
              >
                {s}
                {s !== 'All' && ` (${emis.filter((e) => e.subscription_status === s).length})`}
              </button>
            ))}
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
                <label className={labelCls}>Subscription ID</label>
                <input
                  type="text"
                  placeholder="sub_..."
                  value={formData.subscription_id || ''}
                  onChange={(e) => setFormData({ ...formData, subscription_id: e.target.value })}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Plan ID</label>
                <input
                  type="text"
                  placeholder="plan_..."
                  value={formData.plan_id || ''}
                  onChange={(e) => setFormData({ ...formData, plan_id: e.target.value })}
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
                className="bg-green-600 text-white px-6 py-2 rounded-lg hover:bg-green-700 disabled:opacity-50"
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
              <table className="w-full text-sm">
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
                      'Start',
                      'End',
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
                      <tr key={emi.id} className="hover:bg-blue-50 cursor-pointer" onClick={() => setDetailEMI(emi)}>
                        <td className="px-4 py-3 font-medium whitespace-nowrap">{emi.customer_name}</td>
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
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">{formatDate(emi.emi_start_date)}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{prog.end ? formatDate(prog.end) : '-'}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-3 py-1 rounded-full text-xs font-medium ${getStatusColor(emi.subscription_status)}`}
                          >
                            {emi.subscription_status}
                          </span>
                        </td>
                        <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                          <div className="flex gap-2">
                            <button
                              disabled={!canManage || !!emi.invoice_id}
                              onClick={() => openEdit(emi)}
                              className="text-blue-600 hover:text-blue-800"
                            >
                              <Pencil size={16} />
                            </button>
                            <button
                              aria-label="Delete installment plan"
                              disabled={!!staff && staff.role !== 'owner'}
                              onClick={() => handleDelete(emi.id)}
                              className="text-red-600 hover:text-red-800"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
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
                      ['Created', formatDate(emi.created_at)],
                      ['Subscription ID', emi.subscription_id || '-'],
                      ['Plan ID', emi.plan_id || '-'],
                      ['City / village', emi.city || '-'],
                      ['Address', customer?.address || '-'],
                    ].map(([label, value]) => (
                      <div key={label as string}>
                        <p className="text-xs text-gray-500">{label}</p>
                        <p className="font-medium break-all">{value}</p>
                      </div>
                    ))}
                  </div>

                  <div className="p-6">
                    <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
                      <div className="flex items-center gap-3">
                        <h3 className="text-lg font-bold">Installments</h3>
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
                                  onClick={() => togglePayment(p)}
                                >
                                  Undo
                                </button>
                              </>
                            ) : (
                              <MarkPaid busy={busyPayment === p.id} onPick={(mode) => togglePayment(p, mode)} />
                            )}
                          </ActionMenu>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-gray-400 mt-3">
                      Use an installment's three-dot menu for payments, reminders and receipts. Plan actions are beside
                      the Installments heading.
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

export default EMIs;
