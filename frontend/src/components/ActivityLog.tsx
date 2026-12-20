import { useEffect, useMemo, useState } from 'react';
import { smartFilter } from '../services/smartSearch';
import { useRefreshKey } from '../services/liveRefresh';
import api from '../services/api';
import { Empty, Field, errorText } from './ShopUI';

// Plain-language names for the most common shop actions.
const ACTIONS: Array<[RegExp, string]> = [
  [/^POST \/invoices\/customer\/[^/]+\/payment$/, 'Received khata payment'],
  [/^POST \/invoices\/[^/]+\/payments$/, 'Received invoice payment'],
  [/^POST \/invoices\/[^/]+\/(partial-)?return$/, 'Recorded sales return'],
  [/^POST \/invoices$/, 'Created invoice'],
  [/^PUT \/invoices\/[^/]+$/, 'Edited invoice'],
  [/^DELETE \/invoices\/[^/]+$/, 'Deleted invoice'],
  [/^POST \/estimates\/[^/]+\/convert$/, 'Converted estimate to invoice'],
  [/^POST \/estimates$/, 'Created estimate'],
  [/^PUT \/estimates\/[^/]+$/, 'Edited estimate'],
  [/^DELETE \/estimates\/[^/]+$/, 'Deleted estimate'],
  [/^POST \/customers$/, 'Added customer'],
  [/^PUT \/customers\/[^/]+$/, 'Edited customer'],
  [/^DELETE \/customers\/[^/]+$/, 'Deleted customer'],
  [/^POST \/products$/, 'Added product'],
  [/^PUT \/products\/[^/]+$/, 'Edited product'],
  [/^DELETE \/products\/[^/]+$/, 'Removed product'],
  [/^(POST|PUT) \/payments/, 'Updated installment payment'],
  [/^POST \/razorpay\/webhook/, 'Razorpay AutoPay update'],
  [/^POST \/razorpay\//, 'Changed Razorpay AutoPay'],
  [/^(POST|PUT) \/emis/, 'Changed installment plan'],
  [/^POST \/shop\/purchases/, 'Recorded purchase'],
  [/^(POST|PUT) \/shop\/repairs/, 'Updated repair job'],
  [/^PUT \/shop\/settings/, 'Changed shop settings'],
  [/^(POST|PUT) \/suppliers/, 'Updated supplier records'],
  [/^(POST|PUT) \/business\/expenses/, 'Recorded expense'],
];
export const actionName = (action: string) =>
  ACTIONS.find(([pattern]) => pattern.test(action.replace(/^(\w+) \/api/, '$1')))?.[1] || action;
const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : iso;
};

export default function ActivityLog() {
  const [entries, setEntries] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const [staff, setStaff] = useState(''),
    [search, setSearch] = useState(''),
    [day, setDay] = useState(''),
    [open, setOpen] = useState<string | null>(null);
  const refresh = useRefreshKey();
  useEffect(() => {
    api
      .get('/audit', { params: { limit: 1000 } })
      .then((r) => setEntries(r.data))
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, [refresh]);
  const people = useMemo(
    () => [...new Set(entries.map((e) => e.staff_name || e.staff_id || 'Unknown'))].sort(),
    [entries],
  );
  const rows = smartFilter(
    entries.filter(
      (e) => (!staff || (e.staff_name || e.staff_id || 'Unknown') === staff) && (!day || String(e.at).startsWith(day)),
    ),
    search,
    (e) => `${actionName(e.action)} ${e.action} ${(e.details || []).map((d: any) => d.label + ' ' + d.path).join(' ')}`,
  );
  return (
    <main className="shop-page">
      <header className="shop-page-header">
        <div>
          <p className="shop-eyebrow">ShopSuite / Owner</p>
          <h1>Activity log</h1>
          <p>
            Who changed what. Every saved change is recorded with the staff member, time and records affected. Entries
            cannot be edited or deleted.
          </p>
        </div>
      </header>
      <section className="shop-card shop-toolbar">
        <Field label="Staff">
          <select value={staff} onChange={(e) => setStaff(e.target.value)}>
            <option value="">Everyone</option>
            {people.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
        <Field label="Date">
          <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </Field>
        <Field label="Search">
          <input
            placeholder="Invoice number, customer, action"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        <span>
          {rows.length} of {entries.length} entries
        </span>
      </section>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <section className="shop-card">
        {loading ? (
          <Empty>Loading activity…</Empty>
        ) : !rows.length ? (
          <Empty>No activity matches these filters.</Empty>
        ) : (
          <table className="shop-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Staff</th>
                <th>Action</th>
                <th>Records</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td>{when(e.at)}</td>
                  <td>
                    {e.staff_name || e.staff_id || 'Unknown'}
                    {e.role && <small>{e.role}</small>}
                  </td>
                  <td>
                    {actionName(e.action)}
                    <small>{e.action}</small>
                  </td>
                  <td>
                    {(e.details || []).length ? (
                      <>
                        <button className="shop-secondary" onClick={() => setOpen(open === e.id ? null : e.id)}>
                          {e.changed_count || e.details.length} record
                          {(e.changed_count || e.details.length) === 1 ? '' : 's'}
                          {open === e.id ? ' ▲' : ' ▼'}
                        </button>
                        {open === e.id && (
                          <ul className="text-sm mt-2">
                            {e.details.map((d: any) => (
                              <li key={d.path}>
                                <strong>{d.op}</strong> {d.path.split('/')[0].replace(/_/g, ' ')}{' '}
                                {d.label && `“${d.label}”`}
                                {d.fields?.length ? (
                                  <small>
                                    {' '}
                                    —{' '}
                                    {d.fields
                                      .filter((f: string) => !['updated_at', '_number_key'].includes(f))
                                      .join(', ')}
                                  </small>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                        )}
                      </>
                    ) : (
                      <small>{(e.paths || []).length || '—'}</small>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
