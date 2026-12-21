import { formatDate } from '../utils';
import { useEffect, useMemo, useState } from 'react';
import { smartFilter } from '../services/smartSearch';
import { useRefreshKey } from '../services/liveRefresh';
import { documentAPI } from '../services/api';
import { CustomerMessageActions } from './CustomerMessageActions';
import { addDays, warrantyEnd } from '../services/schedules';
import { Empty, Field, Stat, errorText, today } from './ShopUI';

export default function WarrantyLookup() {
  const [invoices, setInvoices] = useState<any[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const [search, setSearch] = useState(''),
    [filter, setFilter] = useState<'all' | 'active' | 'expiring' | 'expired'>('all');
  const refresh = useRefreshKey();
  useEffect(() => {
    documentAPI
      .getInvoices()
      .then((r) => setInvoices(r.data))
      .catch((e) => setError(errorText(e)))
      .finally(() => setLoading(false));
  }, [refresh]);
  const now = today(),
    soon = addDays(now, 30);
  const items = useMemo(
    () =>
      invoices
        .filter((i) => !i.deleted_at)
        .flatMap((invoice) =>
          (invoice.lines || [])
            .filter((line: any) => line.serial_number || Number(line.warranty_months) > 0)
            .map((line: any) => {
              const months = Number(line.warranty_months) || 0,
                ends = warrantyEnd(invoice.issue_date, months);
              const status = !ends ? 'none' : ends < now ? 'expired' : ends <= soon ? 'expiring' : 'active';
              return {
                key: invoice.id + ':' + line.id,
                invoice,
                line,
                months,
                ends,
                status,
                returned: !!invoice.returned_at,
              };
            }),
        )
        .sort((a, b) => String(b.invoice.issue_date).localeCompare(String(a.invoice.issue_date))),
    [invoices, now, soon],
  );
  const q = search.trim();
  const rows = smartFilter(
    items.filter((r) => filter === 'all' || r.status === filter),
    q,
    (r) =>
      `${r.line.serial_number || ''} ${r.line.model_number || ''} ${r.line.description} ${r.invoice.number} ${r.invoice.customer_name || ''} ${r.invoice.customer_mobile || ''}`,
  );
  const count = (status: string) => items.filter((r) => r.status === status).length;
  const badge = (status: string) =>
    (
      ({
        active: 'Under warranty',
        expiring: 'Ends within 30 days',
        expired: 'Expired',
        none: 'No warranty',
      }) as Record<string, string>
    )[status];
  return (
    <main className="shop-page">
      <header className="shop-page-header">
        <div>
          <p className="shop-eyebrow">ShopSuite / Service</p>
          <h1>Warranty & serial lookup</h1>
          <p>
            Find a sold item by serial number, model, bill number or customer, and see whether it is still under
            warranty. Warranty comes from the months saved on the bill line.
          </p>
        </div>
      </header>
      <section className="shop-card shop-toolbar">
        <Field label="Serial / model / bill / customer">
          <input
            autoFocus
            placeholder="Scan or type a serial number"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </Field>
        <Field label="Show">
          <select value={filter} onChange={(e) => setFilter(e.target.value as any)}>
            <option value="all">All items</option>
            <option value="active">Under warranty</option>
            <option value="expiring">Ending within 30 days</option>
            <option value="expired">Expired</option>
          </select>
        </Field>
      </section>
      <div className="shop-stats">
        <Stat label="Under warranty" value={count('active')} />
        <Stat label="Ending within 30 days" value={count('expiring')} hint="good time to offer extended warranty" />
        <Stat label="Expired" value={count('expired')} />
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      <section className="shop-card">
        {loading ? (
          <Empty>Loading sold items…</Empty>
        ) : !rows.length ? (
          <Empty>
            {q ? 'No sold item matches this search.' : 'No sold items with a serial number or warranty yet.'}
          </Empty>
        ) : (
          <table className="shop-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Serial / model</th>
                <th>Customer</th>
                <th>Bill</th>
                <th>Warranty</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 300).map((r) => (
                <tr key={r.key}>
                  <td>
                    {r.line.description}
                    {r.returned && <small>Bill returned</small>}
                  </td>
                  <td>
                    {r.line.serial_number || '—'}
                    <small>{r.line.model_number || ''}</small>
                  </td>
                  <td>
                    {r.invoice.customer_name || 'Walk-in'}
                    <small>{r.invoice.customer_mobile || ''}</small>
                  </td>
                  <td>
                    {r.invoice.number}
                    <small>{formatDate(r.invoice.issue_date)}</small>
                  </td>
                  <td>
                    {badge(r.status)}
                    <small>{r.ends ? `${r.months} months · until ${r.ends}` : ''}</small>
                  </td>
                  <td>
                    {r.status === 'expiring' && (r.invoice.customer_mobile || r.invoice.customer_id) ? (
                      <CustomerMessageActions
                        label="Send SMS"
                        message={{
                          customer_id: r.invoice.customer_id,
                          customer_name: r.invoice.customer_name,
                          phone: r.invoice.customer_mobile,
                          source: `Warranty ${r.invoice.number}`,
                          template: 'custom',
                          text: `Dear ${r.invoice.customer_name || 'customer'}, the warranty on your ${r.line.description} (bill ${r.invoice.number}) ends on ${r.ends}. Visit ShopSuite for a check-up or extended warranty.`,
                        }}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {rows.length > 300 && (
          <p className="text-sm text-slate-500">
            Showing the latest 300 of {rows.length} items. Search to narrow the list.
          </p>
        )}
      </section>
    </main>
  );
}
