import { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { emiAPI, paymentAPI } from '../services/api';
import { useRefreshKey } from '../services/liveRefresh';
import { smartFilter } from '../services/smartSearch';
import { saveDownload } from '../services/download';
import { toCsv } from '../services/gstReports';
import { buildInstallmentEvents, EVENT_LABELS, type InstallmentEvent } from '../services/installmentHistory';
import type { EMI, Payment } from '../types/index';
import { formatDate } from '../utils/index';
import { Empty, Field, Stat, errorText, money, today } from './ShopUI';
import { eventSummary, eventTime } from './InstallmentTimeline';

const TYPES = [
  ['', 'Everything'],
  ['paid', 'Payments received'],
  ['undone', 'Payments undone'],
  ['edited', 'Corrections'],
  ['created', 'Plans created'],
  ['status', 'Status changes'],
  ['autopay', 'Razorpay AutoPay'],
  ['late_fee', 'Late fees'],
  ['link', 'Payment links'],
] as const;
const PAGE = 200;
const UNKNOWN = 'Not recorded';
// The day an event belongs to, in India.
const day = (at: string) => new Date(at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const monthStart = () => today().slice(0, 8) + '01';

export default function InstallmentHistory() {
  const [emis, setEmis] = useState<EMI[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState('');
  const [type, setType] = useState('');
  const [staff, setStaff] = useState('');
  const [mode, setMode] = useState('');
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(PAGE);
  const refresh = useRefreshKey();
  useEffect(() => {
    Promise.all([emiAPI.getAll(), paymentAPI.getAll()])
      .then(([e, p]) => {
        setEmis(e.data);
        setPayments(p.data);
      })
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, [refresh]);

  const events = useMemo(() => buildInstallmentEvents(emis, payments), [emis, payments]);
  const people = useMemo(() => [...new Set(events.map((e) => e.by || UNKNOWN))].sort(), [events]);
  const modes = useMemo(() => [...new Set(events.map((e) => e.mode).filter(Boolean) as string[])].sort(), [events]);
  const rows = useMemo(
    () =>
      smartFilter(
        events.filter((e) => {
          const d = day(e.at);
          return (
            (!from || d >= from) &&
            (!to || d <= to) &&
            (!type || e.action === type) &&
            (!staff || (e.by || UNKNOWN) === staff) &&
            (!mode || e.mode === mode)
          );
        }),
        search,
        (e) =>
          [e.plan?.customer_name, e.plan?.product_name, e.plan?.city, e.reference, e.note, e.by, eventSummary(e)]
            .filter(Boolean)
            .join(' '),
      ),
    [events, from, to, type, staff, mode, search],
  );
  useEffect(() => setShown(PAGE), [from, to, type, staff, mode, search]);

  const stats = useMemo(() => {
    const paid = rows.filter((e) => e.action === 'paid');
    const group = (key: (e: InstallmentEvent) => string) => {
      const map = new Map<string, { count: number; amount: number }>();
      paid.forEach((e) => {
        const row = map.get(key(e)) || { count: 0, amount: 0 };
        row.count += 1;
        row.amount += Number(e.amount || 0);
        map.set(key(e), row);
      });
      return [...map.entries()].sort((a, b) => b[1].amount - a[1].amount);
    };
    return {
      received: paid.reduce((n, e) => n + Number(e.amount || 0), 0),
      count: paid.length,
      undone: rows.filter((e) => e.action === 'undone').length,
      last: paid[0],
      byStaff: group((e) => e.by || UNKNOWN),
      byMode: group((e) => e.mode || UNKNOWN),
    };
  }, [rows]);
  // The last payment ever received, regardless of filters.
  const latest = useMemo(() => events.find((e) => e.action === 'paid'), [events]);

  async function exportCsv() {
    const csv = toCsv(
      [
        'Time',
        'Event',
        'Customer',
        'Product',
        'Installment',
        'Amount',
        'Mode',
        'Reference',
        'Received on',
        'By',
        'Role',
        'Note / changes',
      ],
      rows.map((e) => [
        eventTime(e),
        EVENT_LABELS[e.action],
        e.plan?.customer_name || '',
        e.plan?.product_name || '',
        e.payment ? e.payment.payment_number : '',
        e.amount ?? '',
        e.mode || '',
        e.reference || '',
        e.received_at || '',
        e.by || UNKNOWN,
        e.role || '',
        e.action === 'paid' ? e.note || '' : [eventSummary(e), e.note].filter(Boolean).join(' · '),
      ]),
    );
    await saveDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `installment-history-${today()}.csv`);
  }

  return (
    <main className="shop-page">
      <header className="shop-page-header">
        <div>
          <h1>Installment history</h1>
          <p>
            Every installment payment received, undone or corrected, and every plan change, with who did it and when.
          </p>
        </div>
        <button className="shop-secondary" disabled={!rows.length} onClick={() => void exportCsv()}>
          <Download size={16} /> Export CSV
        </button>
      </header>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <div className="shop-stats">
        <Stat label="Received in this view" value={money(stats.received)} hint={`${stats.count} payments`} />
        <Stat
          label="Last payment received"
          value={latest ? money(latest.amount || 0) : '—'}
          hint={
            latest
              ? `${latest.plan?.customer_name || 'Customer'} · ${eventTime(latest)}${latest.by ? ` · by ${latest.by}` : ''}`
              : 'No payments yet'
          }
        />
        <Stat
          label="Payments undone"
          value={<span className={stats.undone ? 'text-red-700' : ''}>{stats.undone}</span>}
          hint="In this view"
        />
        <Stat
          label="Collected by"
          value={stats.byStaff[0]?.[0] || '—'}
          hint={
            stats.byStaff[0]
              ? `${money(stats.byStaff[0][1].amount)} · ${stats.byStaff[0][1].count} payments`
              : 'No payments in view'
          }
        />
      </div>
      <section className="shop-card shop-toolbar flex-wrap">
        <Field label="From">
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To">
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label="Event">
          <select aria-label="Event type" value={type} onChange={(e) => setType(e.target.value)}>
            {TYPES.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Staff">
          <select aria-label="Staff" value={staff} onChange={(e) => setStaff(e.target.value)}>
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
        <Field label="Mode">
          <select aria-label="Payment mode" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="">Any</option>
            {modes.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        </Field>
        <Field label="Search">
          <input
            placeholder="Customer, product, reference, note"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        <button
          className="shop-secondary"
          onClick={() => {
            setFrom('');
            setTo('');
            setType('');
            setStaff('');
            setMode('');
            setSearch('');
          }}
        >
          Show all
        </button>
      </section>

      {stats.count > 0 && (
        <div className="grid md:grid-cols-2 gap-4 mb-4">
          {(
            [
              ['Collected by staff', stats.byStaff],
              ['Collected by mode', stats.byMode],
            ] as const
          ).map(([title, list]) => (
            <section key={title} className="shop-card p-4">
              <h2 className="font-semibold mb-2">{title}</h2>
              <table className="shop-table">
                <tbody>
                  {list.map(([name, r]) => (
                    <tr key={name}>
                      <td>{name}</td>
                      <td>{r.count} payments</td>
                      <td className="text-right font-semibold">{money(r.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      )}

      <section className="shop-card">
        {loading ? (
          <Empty>Loading history…</Empty>
        ) : !rows.length ? (
          <Empty>No installment activity matches these filters.</Empty>
        ) : (
          <div className="shop-table-wrap">
            <table className="shop-table" aria-label="Installment history">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Event</th>
                  <th>Customer / product</th>
                  <th>Details</th>
                  <th>Amount</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, shown).map((e) => (
                  <tr key={e.id} data-history-row={e.action}>
                    <td className="whitespace-nowrap">{eventTime(e)}</td>
                    <td>
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                          e.action === 'paid'
                            ? 'bg-green-100 text-green-800'
                            : e.action === 'undone'
                              ? 'bg-red-100 text-red-800'
                              : e.action === 'edited'
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-blue-100 text-blue-800'
                        }`}
                      >
                        {EVENT_LABELS[e.action]}
                      </span>
                    </td>
                    <td>
                      <strong>{e.plan?.customer_name || 'Deleted plan'}</strong>
                      <small>
                        {e.plan?.product_name}
                        {e.plan?.city ? ` · ${e.plan.city}` : ''}
                      </small>
                    </td>
                    <td>
                      {eventSummary(e)}
                      {(e.reference ||
                        e.note ||
                        (e.action === 'paid' && e.received_at && !e.legacy && e.received_at !== day(e.at))) && (
                        <small>
                          {[
                            e.action === 'paid' && e.received_at && !e.legacy && e.received_at !== day(e.at)
                              ? `Received ${formatDate(e.received_at)}`
                              : '',
                            e.reference ? `Ref ${e.reference}` : '',
                            e.note && e.action !== 'created' ? `“${e.note}”` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      )}
                    </td>
                    <td className="whitespace-nowrap">
                      {e.amount !== undefined && e.action !== 'status' && e.action !== 'edited' ? money(e.amount) : ''}
                    </td>
                    <td>
                      {e.by || <span className="text-gray-400">{UNKNOWN}</span>}
                      {e.role && <small>{e.role}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > shown && (
          <div className="p-4 text-center">
            <button className="shop-secondary" onClick={() => setShown(shown + PAGE)}>
              Show more ({rows.length - shown} left)
            </button>
          </div>
        )}
      </section>
      <p className="mt-3 text-sm text-gray-500">
        {rows.length} of {events.length} events. Payments recorded before this history was added show their received
        date, and “{UNKNOWN}” for staff.
      </p>
    </main>
  );
}
