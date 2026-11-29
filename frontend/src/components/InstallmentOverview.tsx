import ActionMenu from './ActionMenu';
import { useRefreshKey } from '../services/liveRefresh';
import { CustomerMessageActions } from './CustomerMessageActions';
import { installmentMessage } from '../services/customerMessages';
import { useEffect, useState } from 'react';
import { emiAPI, paymentAPI } from '../services/api';
import { setPaymentStatus } from '../services/paymentActions';
import type { EMI, Payment } from '../types/index';
import { formatDate, toDate } from '../utils/index';
import { Empty, Stat, errorText, money } from './ShopUI';
import MarkPaid from './MarkPaid';
import { Preview } from './ShopUI';

export default function InstallmentOverview() {
  const [receiptId, setReceiptId] = useState<string | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [emis, setEmis] = useState<EMI[]>([]);
  const [filter, setFilter] = useState('month');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  async function load() {
    const [p, e] = await Promise.all([paymentAPI.getAll(), emiAPI.getAll()]);
    setPayments(p.data);
    setEmis(e.data);
  }
  const refresh = useRefreshKey();
  useEffect(() => {
    load()
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, [refresh]);
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const month = payments.filter((p) => {
    const d = toDate(p.payment_date);
    return d && d >= start && d < end;
  });
  const remaining = payments.filter((p) => p.status === 'Remaining');
  const overdue = remaining.filter((p) => {
    const d = toDate(p.payment_date);
    return d && d < today;
  });
  const rows = (
    filter === 'overdue'
      ? overdue
      : filter === 'remaining'
        ? remaining
        : filter === 'paid'
          ? month.filter((p) => p.status === 'Done')
          : month.filter((p) => p.status === 'Remaining')
  )
    .slice()
    .sort((a, b) => (toDate(a.payment_date)?.getTime() || 0) - (toDate(b.payment_date)?.getTime() || 0));
  const sum = (list: Payment[]) => money(list.reduce((n, p) => n + Number(p.amount || 0), 0));
  return (
    <section className="shop-card">
      {receiptId && (
        <Preview kind="payments" id={receiptId} number="Payment receipt" onClose={() => setReceiptId(null)} />
      )}
      <div className="shop-toolbar">
        <h2>Installments · {now.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}</h2>
        <select aria-label="Installment dashboard filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="month">Due this month</option>
          <option value="overdue">Overdue</option>
          <option value="remaining">All remaining</option>
          <option value="paid">Paid this month</option>
        </select>
      </div>
      <div className="shop-stats p-4">
        <Stat label="Due this month" value={sum(month.filter((p) => p.status === 'Remaining'))} />
        <Stat label="Paid this month" value={sum(month.filter((p) => p.status === 'Done'))} />
        <Stat label="Overdue" value={sum(overdue)} />
        <Stat label="All remaining" value={sum(remaining)} />
      </div>
      {error && (
        <p role="alert" className="p-4 text-red-700">
          {error}
        </p>
      )}
      <div className="shop-table-wrap">
        <table className="shop-table">
          <thead>
            <tr>
              <th>Customer / product</th>
              <th>Due date</th>
              <th>Installment</th>
              <th>Amount</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const emi = emis.find((e) => e.id === p.emi_id);
              return (
                <tr key={p.id}>
                  <td>
                    <strong>{emi?.customer_name || 'Customer'}</strong>
                    <small>{emi?.product_name}</small>
                  </td>
                  <td>
                    {formatDate(p.payment_date)}
                    {toDate(p.payment_date)! < today && p.status === 'Remaining' && (
                      <small className="text-red-700">Overdue</small>
                    )}
                  </td>
                  <td>
                    {p.payment_number} / {emi?.total_emis}
                  </td>
                  <td>{money(p.amount)}</td>
                  <td>
                    <ActionMenu label={`${emi?.customer_name || 'Customer'} EMI ${p.payment_number}`}>
                      {emi && (
                        <div className="shop-actions mb-2">
                          <CustomerMessageActions
                            message={installmentMessage(emi, payments, p)}
                            label={p.status === 'Done' ? 'SMS receipt' : 'SMS reminder'}
                            document={
                              p.status === 'Done'
                                ? { kind: 'payments', id: p.id, number: `EMI-${p.payment_number}-receipt` }
                                : undefined
                            }
                          />
                        </div>
                      )}
                      {p.status === 'Done' ? (
                        <button className="shop-secondary" onClick={() => setReceiptId(p.id)}>
                          Receipt
                        </button>
                      ) : (
                        <MarkPaid
                          busy={busy === p.id}
                          onPick={async (mode) => {
                            setBusy(p.id);
                            setError('');
                            try {
                              await setPaymentStatus(p, 'Done', mode, payments, emis);
                              setReceiptId(p.id);
                              await load();
                            } catch (e) {
                              setError(errorText(e));
                            } finally {
                              setBusy('');
                            }
                          }}
                        />
                      )}
                    </ActionMenu>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <Empty>{loading ? 'Loading installments…' : 'No installments in this view.'}</Empty>}
    </section>
  );
}
