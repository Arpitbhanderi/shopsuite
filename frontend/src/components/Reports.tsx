import { saveDownload } from '../services/download';
import { useFirstLoad, useRefreshKey } from '../services/liveRefresh';
import React, { useEffect, useMemo, useState } from 'react';
import { emiAPI, paymentAPI, customerAPI, reportAPI } from '../services/api';
import type { EMI, Payment, Customer } from '../types/index';
import { formatCurrency, formatDate, toDate, monthKey, monthLabel } from '../utils/index';
import { Download } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';

type Tab = 'overview' | 'due' | 'defaulters' | 'collections';

const Reports: React.FC = () => {
  const [tab, setTab] = useState<Tab>('overview');
  const [payments, setPayments] = useState<Payment[]>([]);
  const [emis, setEmis] = useState<EMI[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);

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
      console.error('Failed to fetch report data:', error);
    } finally {
      firstLoad.done();
      setLoading(false);
    }
  };

  const emiById = useMemo(() => new Map(emis.map((e) => [e.id, e])), [emis]);
  const custById = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const now = new Date();

  // ---------- Overview ----------
  const overview = useMemo(() => {
    const done = payments.filter((p) => p.status === 'Done');
    const remaining = payments.filter((p) => p.status === 'Remaining');
    const collected = done.reduce((s, p) => s + (p.amount || 0), 0);
    const pending = remaining.reduce((s, p) => s + (p.amount || 0), 0);
    const downPayments = emis.reduce((s, e) => s + (e.down_payment || 0), 0);
    const overdue = remaining.filter((p) => {
      const d = toDate(p.payment_date);
      return d && d < now;
    });
    const overdueAmount = overdue.reduce((s, p) => s + (p.amount || 0), 0);
    const rate = collected + pending > 0 ? Math.round((collected / (collected + pending)) * 100) : 0;
    const fileCharges = emis.reduce((s, e) => s + (e.file_charge || 0), 0);
    return {
      collected,
      pending,
      downPayments,
      overdueAmount,
      overdueCount: overdue.length,
      rate,
      fileCharges,
      totalBusiness: emis.reduce((s, e) => s + (e.total || e.product_price + e.file_charge || 0), 0),
      ongoing: emis.filter((e) => e.subscription_status === 'Ongoing').length,
      completed: emis.filter((e) => e.subscription_status === 'Completed').length,
    };
  }, [payments, emis]);

  // ---------- Due payments ----------
  const duePayments = useMemo(() => {
    return payments
      .filter((p) => p.status === 'Remaining')
      .map((p) => {
        const emi = emiById.get(p.emi_id);
        const customer = emi ? custById.get(emi.customer_id) : undefined;
        const due = toDate(p.payment_date);
        const daysOverdue = due ? Math.floor((now.getTime() - due.getTime()) / 86400000) : 0;
        return {
          id: p.id,
          customer_name: emi?.customer_name || '?',
          mobile: customer?.mobile || '-',
          product_name: emi?.product_name || '-',
          payment_number: p.payment_number,
          amount: p.amount,
          due_date: p.payment_date,
          days_overdue: daysOverdue,
        };
      })
      .sort((a, b) => b.days_overdue - a.days_overdue);
  }, [payments, emiById, custById]);

  // ---------- Defaulters (any customer with overdue installments) ----------
  const defaulters = useMemo(() => {
    const map = new Map<string, { name: string; mobile: string; outstanding: number; overdue: number; days: number }>();
    for (const p of payments) {
      if (p.status !== 'Remaining') continue;
      const due = toDate(p.payment_date);
      if (!due || due >= now) continue;
      const emi = emiById.get(p.emi_id);
      if (!emi) continue;
      const customer = custById.get(emi.customer_id);
      const key = emi.customer_id;
      const days = Math.floor((now.getTime() - due.getTime()) / 86400000);
      const entry = map.get(key) || {
        name: emi.customer_name,
        mobile: customer?.mobile || '-',
        outstanding: 0,
        overdue: 0,
        days: 0,
      };
      entry.outstanding += p.amount || 0;
      entry.overdue += 1;
      entry.days = Math.max(entry.days, days);
      map.set(key, entry);
    }
    return [...map.values()].sort((a, b) => b.days - a.days);
  }, [payments, emiById, custById]);

  // ---------- Collections ----------
  const monthly = useMemo(() => {
    const months: Record<string, { collected: number; pending: number }> = {};
    for (const p of payments) {
      const key = monthKey(p.payment_date);
      if (!key) continue;
      months[key] = months[key] || { collected: 0, pending: 0 };
      if (p.status === 'Done') months[key].collected += p.amount || 0;
      else months[key].pending += p.amount || 0;
    }
    return Object.entries(months)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, v]) => ({ name: monthLabel(key), ...v }));
  }, [payments]);

  const topOutstanding = useMemo(() => {
    const map = new Map<string, { name: string; amount: number }>();
    for (const p of payments) {
      if (p.status !== 'Remaining') continue;
      const emi = emiById.get(p.emi_id);
      if (!emi) continue;
      const entry = map.get(emi.customer_id) || { name: emi.customer_name, amount: 0 };
      entry.amount += p.amount || 0;
      map.set(emi.customer_id, entry);
    }
    return [...map.values()].sort((a, b) => b.amount - a.amount).slice(0, 8);
  }, [payments, emiById]);

  const maxOutstanding = topOutstanding[0]?.amount || 1;

  const handleExport = async (type: 'customers' | 'emis' | 'payments') => {
    try {
      const response = await reportAPI.exportCSV(type);
      const blob = new Blob([response.data], { type: 'text/csv' });
      await saveDownload(blob, `${type}-export.csv`);
    } catch (error) {
      console.error('Failed to export:', error);
    }
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'due', label: `Due Payments (${duePayments.length})` },
    { id: 'defaulters', label: `Defaulters (${defaulters.length})` },
    { id: 'collections', label: 'Collections' },
  ];

  const OverviewCard = ({ label, value, sub, valueClass = '' }: any) => (
    <div className="bg-white rounded-lg shadow p-6">
      <h3 className="text-sm font-medium text-gray-600">{label}</h3>
      <p className={`text-3xl font-bold mt-2 ${valueClass}`}>{value}</p>
      {sub && <p className="text-sm text-gray-500 mt-2">{sub}</p>}
    </div>
  );

  return (
    <div className="flex-1 overflow-auto">
      <div className="p-8">
        <div className="shop-page-header">
          <div>
            <h1>Installment exports</h1>
            <p>Due lists and defaulters, and CSV files of customers, plans and payments for your records. Charts and trends are in Insights, Installments.</p>
          </div>
          <div className="shop-actions">
            {(['customers', 'emis', 'payments'] as const).map((t) => (
              <button
                key={t}
                onClick={() => handleExport(t)}
                className="shop-secondary capitalize"
              >
                <Download size={16} />
                {t} CSV
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-2 mb-6">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 rounded-lg font-medium text-sm transition ${
                tab === t.id ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 border hover:bg-gray-50'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {loading ? (
          <p className="p-6 text-center text-gray-500">Loading...</p>
        ) : (
          <>
            {tab === 'overview' && (
              <div className="space-y-6">
                <div className="phone-stat-grid grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                  <OverviewCard
                    label="Total EMI Collected"
                    value={formatCurrency(overview.collected)}
                    sub={`+ ${formatCurrency(overview.downPayments)} down payments`}
                    valueClass="text-green-700"
                  />
                  <OverviewCard
                    label="Pending Collections"
                    value={formatCurrency(overview.pending)}
                    sub={`${duePayments.length} installments remaining`}
                    valueClass="text-orange-600"
                  />
                  <OverviewCard
                    label="Overdue Amount"
                    value={formatCurrency(overview.overdueAmount)}
                    sub={`${overview.overdueCount} overdue installments`}
                    valueClass="text-red-600"
                  />
                  <OverviewCard
                    label="Collection Rate"
                    value={`${overview.rate}%`}
                    sub="of billed EMI amount collected"
                  />
                </div>
                <div className="phone-stat-grid grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
                  <OverviewCard
                    label="Total Business Value"
                    value={formatCurrency(overview.totalBusiness)}
                    sub="product price + file charges"
                  />
                  <OverviewCard label="File Charges Earned" value={formatCurrency(overview.fileCharges)} />
                  <OverviewCard label="Ongoing EMIs" value={overview.ongoing} valueClass="text-blue-600" />
                  <OverviewCard label="Completed EMIs" value={overview.completed} valueClass="text-green-700" />
                </div>
              </div>
            )}

            {tab === 'due' && (
              <div className="bg-white rounded-lg shadow overflow-hidden">
                {duePayments.length === 0 ? (
                  <p className="p-6 text-center text-gray-500">Nothing is due.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="ui-table w-full text-sm">
                      <thead className="bg-gray-50 border-b">
                        <tr>
                          {['Customer', 'Mobile', 'Product', 'EMI #', 'Amount', 'Due Date', 'Status'].map((h) => (
                            <th key={h} className="px-4 py-3 text-left font-medium text-gray-700 whitespace-nowrap">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {duePayments.map((p) => (
                          <tr key={p.id} className={`hover:bg-gray-50 ${p.days_overdue > 0 ? 'bg-red-50' : ''}`}>
                            <td className="px-4 py-3 font-medium whitespace-nowrap">{p.customer_name}</td>
                            <td className="px-4 py-3">{p.mobile}</td>
                            <td className="px-4 py-3 whitespace-nowrap">{p.product_name}</td>
                            <td className="px-4 py-3">{p.payment_number}</td>
                            <td className="px-4 py-3 font-bold">{formatCurrency(p.amount)}</td>
                            <td className="px-4 py-3 whitespace-nowrap">{formatDate(p.due_date)}</td>
                            <td className="px-4 py-3">
                              <span
                                className={`px-3 py-1 rounded-full text-xs font-medium ${
                                  p.days_overdue > 0 ? 'bg-red-100 text-red-800' : 'bg-yellow-100 text-yellow-800'
                                }`}
                              >
                                {p.days_overdue > 0 ? `${p.days_overdue} days overdue` : 'Upcoming'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {tab === 'defaulters' && (
              <div className="bg-white rounded-lg shadow overflow-hidden">
                {defaulters.length === 0 ? (
                  <p className="p-6 text-center text-gray-500">No defaulters. Everyone is on time.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="ui-table w-full text-sm">
                      <thead className="bg-gray-50 border-b">
                        <tr>
                          {['Customer', 'Mobile', 'Overdue EMIs', 'Outstanding', 'Max Days Overdue', 'Severity'].map(
                            (h) => (
                              <th key={h} className="px-4 py-3 text-left font-medium text-gray-700 whitespace-nowrap">
                                {h}
                              </th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {defaulters.map((d, i) => (
                          <tr key={i} className="hover:bg-gray-50">
                            <td className="px-4 py-3 font-medium whitespace-nowrap">{d.name}</td>
                            <td className="px-4 py-3">{d.mobile}</td>
                            <td className="px-4 py-3">{d.overdue}</td>
                            <td className="px-4 py-3 font-bold text-red-600">{formatCurrency(d.outstanding)}</td>
                            <td className="px-4 py-3">{d.days} days</td>
                            <td className="px-4 py-3">
                              <span
                                className={`px-3 py-1 rounded-full text-xs font-medium ${
                                  d.days > 90
                                    ? 'bg-red-100 text-red-800'
                                    : d.days > 30
                                      ? 'bg-orange-100 text-orange-800'
                                      : 'bg-yellow-100 text-yellow-800'
                                }`}
                              >
                                {d.days > 90 ? 'Critical' : d.days > 30 ? 'High' : 'Recent'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {tab === 'collections' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white rounded-lg shadow p-6">
                  <h3 className="text-lg font-bold mb-4">Monthly Collections</h3>
                  <ResponsiveContainer width="100%" height={320}>
                    <BarChart data={monthly}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" />
                      <YAxis tickFormatter={(v) => `₹${(v / 1000).toFixed(0)}k`} />
                      <Tooltip formatter={(value) => formatCurrency(value as number)} />
                      <Legend />
                      <Bar dataKey="collected" fill="#1e6b3e" name="Collected" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="pending" fill="#c98a1d" name="Pending" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="bg-white rounded-lg shadow p-6">
                  <h3 className="text-lg font-bold mb-4">Top Outstanding by Customer</h3>
                  {topOutstanding.length === 0 ? (
                    <p className="text-gray-500 text-sm">Nothing outstanding.</p>
                  ) : (
                    <div className="space-y-4">
                      {topOutstanding.map((c) => (
                        <div key={c.name} className="flex items-center">
                          <span className="w-44 truncate text-sm" title={c.name}>
                            {c.name}
                          </span>
                          <div className="flex-1 bg-gray-200 rounded-full h-2 mx-3">
                            <div
                              className="bg-red-500 h-2 rounded-full"
                              style={{ width: `${(c.amount / maxOutstanding) * 100}%` }}
                            />
                          </div>
                          <span className="w-24 text-right font-bold text-sm">{formatCurrency(c.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default Reports;
