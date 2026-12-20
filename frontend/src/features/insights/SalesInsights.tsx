import { useMemo, useState } from 'react';
import { useShopData } from '../../data/shopData';
import { useUIStore } from '../../store/index';
import {
  change,
  monthlySales,
  periodDays,
  periodPreset,
  previousPeriod,
  salesAnalytics,
  slowStock,
  type Period,
  type PeriodKey,
} from '../../domain/analytics';
import { EmptyState, EntityLink, Skeleton } from '../../ui';
import {
  Amount,
  Change,
  Columns,
  LedgerFigure,
  LedgerStrip,
  Panel,
  ShareRows,
  percent,
  rupees,
  shortRupees,
} from './Charts';

// Sales insights: how much was sold, what it earned, what sold and what did not,
// for a chosen period and against the period before it.

const PRESETS: Array<[PeriodKey, string]> = [
  ['today', 'Today'],
  ['7d', '7 days'],
  ['month', 'This month'],
  ['last-month', 'Last month'],
  ['fy', 'This year (FY)'],
  ['last-fy', 'Last year (FY)'],
  ['all', 'All time'],
];
const dayLabel = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
};

export function usePeriod(initial: PeriodKey = 'month') {
  const params = useUIStore((s) => s.pageParams);
  const setCurrentPage = useUIStore((s) => s.setCurrentPage);
  const page = useUIStore((s) => s.currentPage);
  const key = (params.period as PeriodKey) || initial;
  const period: Period =
    key === 'custom' && params.from && params.to
      ? { key: 'custom', from: params.from, to: params.to, label: `${dayLabel(params.from)} to ${dayLabel(params.to)}` }
      : periodPreset(key === 'custom' ? initial : key);
  // The period lives in the address, so Back and shared links keep it.
  const choose = (next: PeriodKey, range?: { from: string; to: string }) =>
    setCurrentPage(page, next === initial && !range ? {} : { period: next, ...(range || {}) });
  return { period, choose };
}

export function PeriodPicker({ period, choose }: ReturnType<typeof usePeriod>) {
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  return (
    <div className="ins-periods">
      <div className="ui-segment" role="group" aria-label="Period">
        {PRESETS.map(([key, label]) => (
          <button
            key={key}
            aria-pressed={period.key === key}

            onClick={() => choose(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <form
        className="ins-range"
        onSubmit={(e) => {
          e.preventDefault();
          if (from && to && from <= to) choose('custom', { from, to });
        }}
      >
        <label>
          <span>From</span>
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          <span>To</span>
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button className="shop-secondary" disabled={!from || !to || from > to}>
          Show dates
        </button>
      </form>
    </div>
  );
}

export default function SalesInsights() {
  const { invoices, products, loading, error, reload } = useShopData(['invoices', 'products']);
  const picker = usePeriod('month');
  const { period } = picker;
  const before = previousPeriod(period);
  const now = useMemo(() => salesAnalytics(invoices, products, period), [invoices, products, period.from, period.to]);
  const then = useMemo(
    () => (before ? salesAnalytics(invoices, products, before) : null),
    [invoices, products, before?.from, before?.to],
  );
  const months = useMemo(() => monthlySales(invoices, new Date(), 12), [invoices]);
  const slow = useMemo(() => slowStock(invoices, products, 90), [invoices, products]);
  const [productView, setProductView] = useState<'revenue' | 'profit'>('revenue');
  const against = before?.label || 'previous period';
  const days = periodDays(period) || 0;

  if (loading && !invoices.length)
    return (
      <main className="shop-page ins-page">
        <Skeleton rows={6} />
      </main>
    );

  const topProducts = [...now.products]
    .sort((a, b) => (productView === 'profit' ? b.profit - a.profit : b.revenue - a.revenue))
    .slice(0, 10);
  const bestType = [...now.saleTypes].sort((a, b) => b.sales - a.sales)[0];
  const busiest = [...now.weekdays].sort((a, b) => b.average - a.average)[0];
  const slowValue = slow.reduce((n, p) => n + p.value, 0);

  return (
    <main className="shop-page ins-page">
      <header className="shop-page-header">
        <div>
          <h1>Sales</h1>
          <p>
            {period.label}
            {before ? `, compared with the ${against}` : ''}. Net of returns. Old EMI-generated bills are left out, as
            in the GST report.
          </p>
        </div>
      </header>
      <PeriodPicker key={`${period.from}:${period.to}`} {...picker} />
      {error && (
        <div role="alert" className="ui-alert">
          <span>{`Sales could not load: ${error}. Check the connection, then try again.`}</span>
          <button className="shop-secondary" onClick={() => void reload()}>
            Try again
          </button>
        </div>
      )}

      {error && !invoices.length ? null : !now.bills && !now.sales ? (
        <EmptyState title="No sales in this period">
          Pick a longer period, or make a bill in Sell to see it here.
        </EmptyState>
      ) : (
        <>
          <LedgerStrip label="Key figures">
            <LedgerFigure
              label="Net sales"
              note={<Change value={change(now.sales, then?.sales || 0)} against={against} />}
            >
              <Amount value={now.sales} total />
            </LedgerFigure>
            <LedgerFigure label="Bills" note={<Change value={change(now.bills, then?.bills || 0)} against={against} />}>
              {now.bills}
            </LedgerFigure>
            <LedgerFigure
              label="Average bill"
              note={<Change value={change(now.averageBill, then?.averageBill || 0)} against={against} />}
            >
              <Amount value={now.averageBill} />
            </LedgerFigure>
            <LedgerFigure
              label="Gross profit"
              note={
                <small className="ins-change">
                  {now.margin === null ? 'No purchase costs recorded' : `${percent(now.margin, 1)} margin`}
                </small>
              }
            >
              <Amount value={now.profit} />
            </LedgerFigure>
            <LedgerFigure
              label="Still due on these bills"
              tone={now.due > 0 ? 'bad' : undefined}
              note={<small className="ins-change">{rupees(now.collected)} received</small>}
            >
              <Amount value={now.due} />
            </LedgerFigure>
          </LedgerStrip>

          {now.costCoverage < 0.999 && now.revenue > 0 && (
            <p className="ui-alert">
              <span>
                {now.missingCost} {now.missingCost === 1 ? 'item line has' : 'item lines have'} no purchase cost, so
                profit covers {percent(now.costCoverage)} of sales. Add the cost price in Stock &amp; service, Products,
                and new bills will carry it.
              </span>
            </p>
          )}

          <div className="ins-grid">
            {days > 1 && days <= 92 && (
              <Panel
                wide
                title={`Best day: ${dayLabel([...now.days].sort((a, b) => b.sales - a.sales)[0]?.date || period.to)}, ${rupees(Math.max(0, ...now.days.map((d) => d.sales)))}`}
                detail={`Net sales for each day, ${period.label.toLowerCase()}. Days with no bills show as gaps.`}
              >
                <Columns
                  name="Net sales by day"
                  data={now.days.map((d) => ({
                    key: d.date,
                    label: dayLabel(d.date),
                    value: d.sales,
                    title: `${dayLabel(d.date)}: ${rupees(d.sales)}, ${d.bills} bills`,
                  }))}
                />
              </Panel>
            )}
            <Panel
              wide
              title={`This month so far: ${rupees(months[months.length - 1]?.sales || 0)}`}
              detail="Net sales for the last 12 months, with gross profit beside each month where purchase costs are known."
            >
              <Columns
                name="Net sales and gross profit by month"
                valueLabel="Net sales"
                pairLabel="Gross profit"
                data={months.map((m) => ({
                  key: m.key,
                  label: m.label,
                  value: m.sales,
                  pair: Math.max(0, m.profit),
                  emphasis: m.current,
                  title: `${m.label} ${m.year}: ${rupees(m.sales)} sales, ${rupees(m.profit)} profit, ${m.bills} bills`,
                }))}
              />
            </Panel>

            <Panel
              title={now.categories[0] ? `${now.categories[0].label} brings in the most` : 'Categories'}
              detail="Revenue before GST, with the margin where costs are known."
            >
              <ShareRows
                empty="No items sold in this period."
                rows={now.categories.slice(0, 8).map((c) => ({
                  key: c.key,
                  label: c.label,
                  value: c.revenue,
                  share: c.share,
                  note:
                    c.margin === null
                      ? 'Margin not known'
                      : `${percent(c.margin, 1)} margin, ${rupees(c.profit)} profit`,
                }))}
              />
            </Panel>

            <Panel
              title={bestType ? `${bestType.label}: ${percent(bestType.share)} of sales` : 'How customers paid'}
              detail="Net sales by how the bill was settled."
            >
              <ShareRows
                empty="No sales in this period."
                rows={now.saleTypes.map((t) => ({
                  key: t.key,
                  label: `${t.label} (${t.bills})`,
                  value: t.sales,
                  share: t.share,
                }))}
              />
            </Panel>

            <Panel
              wide
              title="Top products"
              detail={
                productView === 'profit'
                  ? 'Ranked by gross profit. Products without a cost price are ranked by their full revenue.'
                  : 'Ranked by revenue before GST.'
              }
              action={
                <div className="ui-segment" role="group" aria-label="Rank products by">
                  <button
                    aria-pressed={productView === 'revenue'}

                    onClick={() => setProductView('revenue')}
                  >
                    Revenue
                  </button>
                  <button
                    aria-pressed={productView === 'profit'}

                    onClick={() => setProductView('profit')}
                  >
                    Profit
                  </button>
                </div>
              }
            >
              <div className="shop-table-wrap">
                <table className="shop-table ins-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th className="num">Sold</th>
                      <th className="num">Revenue</th>
                      <th className="num">Profit</th>
                      <th className="num">Margin</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topProducts.map((p) => (
                      <tr key={p.key}>
                        <td>
                          {p.key.startsWith('text:') ? (
                            p.label
                          ) : (
                            <EntityLink kind="product" id={p.key}>
                              {p.label}
                            </EntityLink>
                          )}
                        </td>
                        <td className="num">{Number.isInteger(p.quantity) ? p.quantity : p.quantity.toFixed(1)}</td>
                        <td className="num">{rupees(p.revenue)}</td>
                        <td className="num">{p.margin === null ? 'Not known' : rupees(p.profit)}</td>
                        <td className="num">{percent(p.margin, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel title="Brands" detail="Revenue before GST by the brand on the product.">
              <ShareRows
                empty="No catalogue items sold in this period."
                rows={now.brands.slice(0, 8).map((b) => ({
                  key: b.key,
                  label: b.label,
                  value: b.revenue,
                  share: b.share,
                  note: b.margin === null ? undefined : `${percent(b.margin, 1)} margin`,
                }))}
              />
            </Panel>

            <Panel
              title="Best customers"
              detail="Named customers by net sales in this period. Walk-in sales are not listed."
            >
              {now.customers.length ? (
                <ol className="ins-list">
                  {now.customers.slice(0, 8).map((c) => (
                    <li key={c.id}>
                      <EntityLink kind="customer" id={c.id}>
                        {c.name}
                      </EntityLink>
                      <span>
                        {rupees(c.sales)}{' '}
                        <small>
                          {c.bills} {c.bills === 1 ? 'bill' : 'bills'}
                        </small>
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="ins-empty">No bills to named customers in this period.</p>
              )}
            </Panel>

            {days >= 7 && (
              <Panel
                title={busiest?.average ? `${busiest.day} is the busiest day` : 'Weekdays'}
                detail="Average net sales on the days of each weekday that had at least one bill."
              >
                <Columns
                  name="Average sales by weekday"
                  height={120}
                  data={now.weekdays.map((w) => ({
                    key: w.day,
                    label: w.day.slice(0, 3),
                    value: w.average,
                    title: `${w.day}: ${rupees(w.average)} on an average day, ${w.bills} bills in all`,
                  }))}
                />
              </Panel>
            )}

            <Panel title={`Returns: ${rupees(now.returns.amount)}`} detail="Return credits on bills from this period.">
              <p className="ins-sentence">
                {now.returns.count ? (
                  <>
                    {now.returns.count} {now.returns.count === 1 ? 'bill was' : 'bills were'} returned in part or in
                    full, {percent(now.returns.rate, 1)} of what was billed. The bill-by-bill list is in GST &amp;
                    bills.
                  </>
                ) : (
                  'No returns on bills from this period.'
                )}
              </p>
            </Panel>

            <Panel
              wide
              title={
                slow.length
                  ? `${shortRupees(slowValue)} is sitting in stock that has not sold for 90 days`
                  : 'Everything in stock sold in the last 90 days'
              }
              detail="Products with stock and no sale in the last 90 days, by money tied up at purchase cost. This does not depend on the period above."
            >
              {slow.length ? (
                <div className="shop-table-wrap">
                  <table className="shop-table ins-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th className="num">In stock</th>
                        <th className="num">At cost</th>
                        <th>Last sold</th>
                      </tr>
                    </thead>
                    <tbody>
                      {slow.slice(0, 12).map((p) => (
                        <tr key={p.id}>
                          <td>
                            <EntityLink kind="product" id={p.id}>
                              {p.name}
                            </EntityLink>
                            <small>{p.category}</small>
                          </td>
                          <td className="num">
                            {p.stock} {p.unit}
                          </td>
                          <td className="num">{p.value ? rupees(p.value) : 'No cost'}</td>
                          <td>{p.lastSold ? `${dayLabel(p.lastSold)}, ${p.idleDays} days ago` : 'Never sold'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {slow.length > 12 && (
                    <p className="ins-empty">{slow.length - 12} more idle products are not shown.</p>
                  )}
                </div>
              ) : (
                <p className="ins-empty">Nothing is idle.</p>
              )}
            </Panel>
          </div>
        </>
      )}
    </main>
  );
}
