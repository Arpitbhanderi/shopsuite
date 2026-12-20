import ActionMenu from './ActionMenu';
import { smartFilter } from '../services/smartSearch';
import { useFirstLoad, useRefreshKey } from '../services/liveRefresh';
import { CustomerMessageActions } from './CustomerMessageActions';
import { installmentMessage } from '../services/customerMessages';
import React, { useEffect, useMemo, useState } from 'react';
import { emiAPI, paymentAPI, customerAPI } from '../services/api';
import { correctPayment, setPaymentStatus, type PaymentDetails } from '../services/paymentActions';
import PaymentDialog, { type PaymentDialogState } from './PaymentDialog';
import { receivedOn } from '../services/installmentHistory';
import { COLLECTION_FILTERS, collectionOf, matchesCollection } from '../services/collection';

// How a paid installment was received. Razorpay charges carry a pay_ reference.
const MODE_FILTERS: Array<[string, string]> = [
  ['', 'Any payment mode'],
  ['Razorpay', 'Razorpay AutoPay'],
  ['Mandate', 'Mandate (outside Razorpay)'],
  ['Cash', 'Cash'],
  ['UPI', 'UPI'],
  ['Card', 'Card'],
  ['Bank transfer', 'Bank transfer'],
  ['Cheque', 'Cheque'],
];
const modeOf = (p: Payment) => (/^pay_/.test(p.reference_id || '') ? 'Razorpay' : p.mode || '');
import MarkPaid from './MarkPaid';
import CollectDialog, { CollectInfo, CollectMenuItems, type CollectState } from './InstallmentCollect';
import { Preview, errorText } from './ShopUI';
import type { EMI, Payment, Customer } from '../types/index';
import { formatCurrency, formatDate, toDate } from '../utils/index';
import { Search, RotateCcw, IndianRupee, AlertTriangle, CalendarClock } from 'lucide-react';
import { EntityLink } from '../ui';

type StatusFilter = 'All' | 'Done' | 'Remaining' | 'Overdue' | 'Received today';

interface Row extends Payment {
  customer_name: string;
  customer_id: string;
  mobile: string;
  product_name: string;
  overdue: boolean;
}

const Payments: React.FC = () => {
  const [payments, setPayments] = useState<Payment[]>([]);
  const [emis, setEmis] = useState<EMI[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<PaymentDialogState | null>(null);
  const [collect, setCollect] = useState<CollectState | null>(null);
  const [modeFilter, setModeFilter] = useState('');
  const [planMethod, setPlanMethod] = useState('');

  const refresh = useRefreshKey(),
    firstLoad = useFirstLoad();
  useEffect(() => {
    fetchData();
  }, [refresh]);

  const fetchData = async () => {
    try {
      if (firstLoad.first) setLoading(true);
      const [pRes, eRes, cRes] = await Promise.all([paymentAPI.getAll(), emiAPI.getAll(), customerAPI.getAll()]);
      setPayments(pRes.data);
      setEmis(eRes.data);
      setCustomers(cRes.data);
    } catch (error) {
      console.error('Failed to fetch payments:', error);
    } finally {
      firstLoad.done();
      setLoading(false);
    }
  };

  const rows: Row[] = useMemo(() => {
    const emiById = new Map(emis.map((e) => [e.id, e]));
    const custById = new Map(customers.map((c) => [c.id, c]));
    const now = new Date();

    return payments
      .map((p) => {
        const emi = emiById.get(p.emi_id);
        const customer = emi ? custById.get(emi.customer_id) : undefined;
        const due = toDate(p.payment_date);
        return {
          ...p,
          customer_name: emi?.customer_name || customer?.name || 'Unknown',
          customer_id: emi?.customer_id || '',
          mobile: customer?.mobile || '',
          product_name: emi?.product_name || '-',
          overdue: p.status === 'Remaining' && !!due && due < now,
        };
      })
      .sort((a, b) => {
        const da = toDate(a.payment_date)?.getTime() || 0;
        const db = toDate(b.payment_date)?.getTime() || 0;
        return da - db;
      });
  }, [payments, emis, customers]);

  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const filtered = useMemo(() => {
    return smartFilter(
      rows.filter(
        (r) =>
          (statusFilter !== 'Done' || r.status === 'Done') &&
          (statusFilter !== 'Remaining' || r.status === 'Remaining') &&
          (statusFilter !== 'Overdue' || r.overdue) &&
          (statusFilter !== 'Received today' || (r.status === 'Done' && receivedOn(r) === todayKey)) &&
          (!modeFilter || (r.status === 'Done' && modeOf(r) === modeFilter)) &&
          (!planMethod ||
            (() => {
              const plan = emis.find((e) => e.id === r.emi_id);
              return !!plan && matchesCollection(collectionOf(plan, payments), planMethod);
            })()),
      ),
      searchTerm,
      (r) => `${r.customer_name} ${r.product_name} ${r.mobile} ${r.received_by || ''} ${r.reference_id || ''}`,
    );
  }, [rows, searchTerm, statusFilter, modeFilter, planMethod, emis, payments]);

  const summary = useMemo(() => {
    const collected = rows.filter((r) => r.status === 'Done').reduce((s, r) => s + r.amount, 0);
    const pending = rows.filter((r) => r.status === 'Remaining').reduce((s, r) => s + r.amount, 0);
    const overdue = rows.filter((r) => r.overdue);
    const overdueAmount = overdue.reduce((s, r) => s + r.amount, 0);
    const now = new Date();
    const thisMonth = rows.filter((r) => {
      const d = toDate(r.payment_date);
      return r.status === 'Remaining' && d && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    });
    return {
      collected,
      pending,
      overdueCount: overdue.length,
      overdueAmount,
      dueThisMonth: thisMonth.length,
      dueThisMonthAmount: thisMonth.reduce((s, r) => s + r.amount, 0),
    };
  }, [rows]);

  const toggle = async (row: Row, mode: string, details: PaymentDetails = {}, fromDialog = false) => {
    const newStatus = row.status === 'Done' ? 'Remaining' : 'Done';
    try {
      setBusyId(row.id);
      setError('');
      const emiStatus = await setPaymentStatus(row, newStatus, mode, payments, emis, details);
      setPayments((prev) => prev.map((p) => (p.id === row.id ? { ...p, status: newStatus, mode } : p)));
      if (emiStatus) {
        setEmis((prev) => prev.map((e) => (e.id === row.emi_id ? { ...e, subscription_status: emiStatus } : e)));
      }
      if (newStatus === 'Done') setReceiptId(row.id);
      void fetchData(); // Picks up who recorded it.
    } catch (error) {
      if (fromDialog) throw error;
      setError(errorText(error));
      await fetchData();
    } finally {
      setBusyId(null);
    }
  };

  const StatCard = ({ icon: Icon, label, value, sub, color }: any) => (
    <div className="bg-white rounded-lg shadow p-5 flex items-center gap-4">
      <div className={`${color} rounded-lg p-3 text-white`}>
        <Icon size={22} />
      </div>
      <div>
        <p className="text-xs text-gray-500">{label}</p>
        <p className="text-xl font-bold">{value}</p>
        {sub && <p className="text-xs text-gray-400">{sub}</p>}
      </div>
    </div>
  );

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-8">
        <div className="shop-page-header">
          <div>
            <h1>Installment payments</h1>
            <p>Each installment of every plan, paid or still due. Mark paid, print a receipt or send a reminder.</p>
          </div>
        </div>

        {error && (
          <p role="alert" className="mb-4 text-red-700">
            {error}
          </p>
        )}
        {receiptId && (
          <Preview kind="payments" id={receiptId} number="Payment receipt" onClose={() => setReceiptId(null)} />
        )}
        {dialog && (
          <PaymentDialog
            state={dialog}
            plan={emis.find((e) => e.id === dialog.payment.emi_id)}
            onClose={() => setDialog(null)}
            onSubmit={async (mode, details) => {
              const row = rows.find((r) => r.id === dialog.payment.id)!;
              if (dialog.kind === 'edit') {
                await correctPayment(row, mode, details);
                await fetchData();
              } else await toggle(row, mode, details, true);
            }}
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
        {/* Summary cards */}
        <div className="phone-stat-grid grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
          <StatCard
            icon={IndianRupee}
            label="Total Collected"
            value={formatCurrency(summary.collected)}
            color="bg-green-600"
          />
          <StatCard
            icon={IndianRupee}
            label="Total Pending"
            value={formatCurrency(summary.pending)}
            color="bg-orange-500"
          />
          <StatCard
            icon={AlertTriangle}
            label="Overdue"
            value={formatCurrency(summary.overdueAmount)}
            sub={`${summary.overdueCount} installment${summary.overdueCount !== 1 ? 's' : ''}`}
            color="bg-red-600"
          />
          <StatCard
            icon={CalendarClock}
            label="Due This Month"
            value={formatCurrency(summary.dueThisMonthAmount)}
            sub={`${summary.dueThisMonth} installment${summary.dueThisMonth !== 1 ? 's' : ''}`}
            color="bg-blue-600"
          />
        </div>

        {/* Search + filters */}
        <div className="list-filters flex flex-col md:flex-row gap-4 mb-6">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-3 text-gray-400" size={20} />
            <input
              type="text"
              placeholder="Search by customer, mobile or product..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="list-chips flex flex-wrap gap-2">
            <select
              aria-label="Filter by payment mode"
              value={modeFilter}
              onChange={(e) => setModeFilter(e.target.value)}
              className="px-3 py-2 rounded-lg border bg-white text-sm"
            >
              {MODE_FILTERS.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by how the plan is paid"
              value={planMethod}
              onChange={(e) => setPlanMethod(e.target.value)}
              className="px-3 py-2 rounded-lg border bg-white text-sm"
            >
              {COLLECTION_FILTERS.map(([key, label]) => (
                <option key={key} value={key}>
                  {key ? `Plan: ${label}` : 'Any plan payment method'}
                </option>
              ))}
            </select>
            {(['All', 'Remaining', 'Overdue', 'Done', 'Received today'] as StatusFilter[]).map((s) => (
              <button
                key={s}
                aria-pressed={statusFilter === s}
                onClick={() => setStatusFilter(s)}
                className={`px-4 py-2 rounded-lg font-medium text-sm transition ${
                  statusFilter === s ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 border hover:bg-gray-50'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        {/* Payments table */}
        <div className="bg-white rounded-lg shadow overflow-hidden">
          {loading ? (
            <p className="p-6 text-center text-gray-500">Loading...</p>
          ) : filtered.length === 0 ? (
            <p className="p-6 text-center text-gray-500">No payments found</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="ui-table phone-payments w-full text-sm">
                <thead className="bg-gray-50 border-b">
                  <tr>
                    {[
                      'Customer',
                      'Mobile',
                      'Product',
                      'EMI #',
                      'Amount',
                      'Due Date',
                      'Status',
                      'Received',
                      'Action',
                    ].map((h) => (
                      <th key={h} className="px-4 py-3 text-left font-medium text-gray-700 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filtered.map((row) => (
                    <tr key={row.id} className={`hover:bg-gray-50 ${row.overdue ? 'bg-red-50' : ''}`}>
                      <td className="px-4 py-3 font-medium whitespace-nowrap">
                        <EntityLink kind="customer" id={row.customer_id}>
                          {row.customer_name}
                        </EntityLink>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">{row.mobile}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <EntityLink kind="plan" id={row.emi_id}>
                          {row.product_name}
                        </EntityLink>
                      </td>
                      <td className="px-4 py-3">{row.payment_number}</td>
                      <td className="px-4 py-3 font-semibold">
                        {formatCurrency(row.amount)}
                        <div className="font-normal">
                          <CollectInfo payment={row} />
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {formatDate(row.payment_date)}
                        {row.overdue && <span className="ml-2 text-xs text-red-600 font-medium">OVERDUE</span>}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`px-3 py-1 rounded-full text-xs font-medium ${
                            row.status === 'Done' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {row.status === 'Done' ? 'Paid' : 'Pending'}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {row.status === 'Done' ? (
                          <>
                            {formatDate(receivedOn(row))}
                            <span className="block text-xs text-gray-500">
                              {[
                                modeOf(row) === 'Razorpay' ? 'Razorpay AutoPay' : row.mode,
                                row.received_by && row.received_by !== 'Razorpay' && `by ${row.received_by}`,
                              ]
                                .filter(Boolean)
                                .join(' · ') || '-'}
                            </span>
                          </>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <ActionMenu label={`${row.customer_name} EMI ${row.payment_number}`}>
                          <div className="shop-actions mb-2">
                            <CustomerMessageActions
                              message={installmentMessage(
                                emis.find((e) => e.id === row.emi_id) || {
                                  id: row.emi_id,
                                  customer_name: row.customer_name,
                                  product_name: row.product_name,
                                },
                                payments,
                                row,
                                customers.find((c) => c.id === emis.find((e) => e.id === row.emi_id)?.customer_id),
                              )}
                              label={row.status === 'Done' ? 'SMS receipt' : 'SMS reminder'}
                              document={
                                row.status === 'Done'
                                  ? { kind: 'payments', id: row.id, number: `EMI-${row.payment_number}-receipt` }
                                  : undefined
                              }
                            />
                          </div>
                          {row.status === 'Remaining' ? (
                            <MarkPaid
                              busy={busyId === row.id}
                              onPick={(mode) => toggle(row, mode)}
                              onDetails={() => setDialog({ kind: 'pay', payment: row })}
                            />
                          ) : (
                            <div className="flex items-center gap-2">
                              <button className="shop-secondary" onClick={() => setReceiptId(row.id)}>
                                Receipt
                              </button>
                              <button
                                className="shop-secondary"
                                onClick={() => setDialog({ kind: 'edit', payment: row })}
                              >
                                Correct details
                              </button>
                              <button
                                onClick={() => setDialog({ kind: 'undo', payment: row })}
                                disabled={busyId === row.id}
                                className="bg-gray-200 text-gray-700 px-3 py-1.5 rounded-lg text-xs font-medium hover:bg-gray-300 disabled:opacity-50 flex items-center gap-1"
                              >
                                <RotateCcw size={14} /> Undo
                              </button>
                            </div>
                          )}
                          <CollectMenuItems payment={row} onOpen={setCollect} />
                        </ActionMenu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <p className="mt-4 text-sm text-gray-600">
          Showing {filtered.length} of {rows.length} installments
        </p>
      </div>
    </div>
  );
};

export default Payments;
