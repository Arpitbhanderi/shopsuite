import { useMemo } from 'react';
import type { EMI, Payment, Product } from '../types/index';
import { formatDate, toDate } from '../utils/index';
import { Stat, money } from './ShopUI';
import './InstallmentDashboard.css';

const DAY = 86400000;
const num = (v: unknown) => Number(v) || 0;
const sum = (list: Payment[]) => list.reduce((n, p) => n + num(p.amount), 0);
const monthKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}`;

export function computeInstallmentStats(emis: EMI[], payments: Payment[], products: Product[], now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const emiById = new Map(emis.map((e) => [e.id, e]));
  const costById = new Map(products.map((p) => [p.id, p.cost_price]));
  const live = payments.filter((p) => emiById.has(p.emi_id));
  const dated = (p: Payment) => toDate(p.payment_date);

  const remaining = live.filter((p) => p.status === 'Remaining');
  const done = live.filter((p) => p.status === 'Done');
  const overdue = remaining.filter((p) => {
    const d = dated(p);
    return d && d < today;
  });
  const daysFrom = (n: number) => new Date(today.getTime() + n * DAY);
  const inRange = (list: Payment[], from: Date, to: Date) =>
    list.filter((p) => {
      const d = dated(p);
      return d && d >= from && d < to;
    });
  const next7 = inRange(remaining, today, daysFrom(8));
  const next30 = inRange(remaining, today, daysFrom(31));
  const dueToday = inRange(remaining, today, daysFrom(1));

  const ageDays = (p: Payment) => Math.floor((today.getTime() - dated(p)!.getTime()) / DAY);
  const aging = [
    { label: '1–7 days', list: overdue.filter((p) => ageDays(p) <= 7) },
    { label: '8–30 days', list: overdue.filter((p) => ageDays(p) > 7 && ageDays(p) <= 30) },
    { label: '31–60 days', list: overdue.filter((p) => ageDays(p) > 30 && ageDays(p) <= 60) },
    { label: '60+ days', list: overdue.filter((p) => ageDays(p) > 60) },
  ].map((b) => ({ label: b.label, count: b.list.length, amount: sum(b.list) }));

  const overdueByCustomer = new Map<string, { name: string; amount: number; count: number; oldest: number }>();
  overdue.forEach((p) => {
    const e = emiById.get(p.emi_id)!;
    const row = overdueByCustomer.get(e.customer_id) || {
      name: e.customer_name || 'Customer',
      amount: 0,
      count: 0,
      oldest: 0,
    };
    row.amount += num(p.amount);
    row.count += 1;
    row.oldest = Math.max(row.oldest, ageDays(p));
    overdueByCustomer.set(e.customer_id, row);
  });
  const topOverdue = [...overdueByCustomer.values()].sort((a, b) => b.amount - a.amount).slice(0, 5);

  const upcoming = remaining
    .filter((p) => {
      const d = dated(p);
      return d && d >= today;
    })
    .sort((a, b) => dated(a)!.getTime() - dated(b)!.getTime())
    .slice(0, 8);

  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
    return {
      date: d,
      key: monthKey(d),
      label: d.toLocaleDateString('en-IN', { month: 'short' }),
      current: i === 5,
      collected: 0,
      scheduled: 0,
      late: 0,
    };
  });
  live.forEach((p) => {
    const d = dated(p);
    if (!d) return;
    const m = months.find((x) => x.key === monthKey(d));
    if (!m) return;
    if (p.status === 'Done') m.collected += num(p.amount);
    else if (d < today) m.late += num(p.amount);
    else m.scheduled += num(p.amount);
  });

  // Profit = file charge (finance income) + product margin where a cost price is known.
  // Recognised in proportion to how much of the plan total has been collected.
  const paidByEmi = new Map<string, number>();
  done.forEach((p) => paidByEmi.set(p.emi_id, (paidByEmi.get(p.emi_id) || 0) + num(p.amount)));
  let expectedProfit = 0,
    earnedProfit = 0,
    fileCharges = 0,
    margin = 0,
    unknownCost = 0;
  emis.forEach((e) => {
    const cost = e.product_id ? costById.get(e.product_id) : undefined;
    const hasCost = cost !== undefined && cost !== null && num(cost) > 0;
    if (!hasCost) unknownCost += 1;
    const m = hasCost ? num(e.product_price) - num(cost) : 0;
    const profit = num(e.file_charge) + m;
    const total = num(e.total) || num(e.product_price) + num(e.file_charge);
    const collected = Math.min(total, num(e.down_payment) + (paidByEmi.get(e.id) || 0));
    fileCharges += num(e.file_charge);
    margin += m;
    expectedProfit += profit;
    earnedProfit += total > 0 ? profit * (collected / total) : 0;
  });

  const collectedTotal = emis.reduce((n, e) => n + num(e.down_payment), 0) + sum(done);
  const outstanding = sum(remaining);
  const book = collectedTotal + outstanding;
  const active = emis.filter((e) => e.subscription_status === 'Ongoing').length;
  const defaulted = emis.filter((e) => e.subscription_status === 'Defaulted').length;
  const startMonth = new Date(now.getFullYear(), now.getMonth(), 1),
    endMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const monthDone = done.filter((p) => {
    const d = dated(p);
    return d && d >= startMonth && d < endMonth;
  });
  const monthDue = inRange(remaining, startMonth, endMonth);
  const monthTotal = sum(monthDone) + sum(monthDue);

  return {
    today,
    remaining,
    overdue,
    aging,
    topOverdue,
    upcoming,
    months,
    dueToday: sum(dueToday),
    dueTodayCount: dueToday.length,
    next7: sum(next7),
    next7Count: next7.length,
    next30: sum(next30),
    next30Count: next30.length,
    overdueAmount: sum(overdue),
    overdueCustomers: overdueByCustomer.size,
    outstanding,
    collectedTotal,
    collectionRate: book > 0 ? collectedTotal / book : 0,
    active,
    defaulted,
    plans: emis.length,
    expectedProfit,
    earnedProfit,
    pendingProfit: Math.max(0, expectedProfit - earnedProfit),
    fileCharges,
    margin,
    unknownCost,
    monthCollected: sum(monthDone),
    monthRemaining: sum(monthDue),
    monthProgress: monthTotal > 0 ? sum(monthDone) / monthTotal : 0,
  };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

export default function InstallmentDashboard({
  emis,
  payments,
  products,
}: {
  emis: EMI[];
  payments: Payment[];
  products: Product[];
}) {
  const s = useMemo(() => computeInstallmentStats(emis, payments, products), [emis, payments, products]);
  const maxMonth = Math.max(1, ...s.months.map((m) => m.collected + m.late + m.scheduled));
  const maxAge = Math.max(1, ...s.aging.map((a) => a.amount));
  const emiOf = (p: Payment) => emis.find((e) => e.id === p.emi_id);
  const daysUntil = (p: Payment) => Math.round((toDate(p.payment_date)!.getTime() - s.today.getTime()) / DAY);

  return (
    <div className="idash">
      <div className="shop-stats idash-stats">
        <Stat
          label="Outstanding to collect"
          value={money(s.outstanding)}
          hint={`${s.remaining.length} installments across ${s.active} active plans`}
        />
        <Stat
          label="Due in next 7 days"
          value={money(s.next7)}
          hint={`${s.next7Count} installments · ${money(s.dueToday)} today`}
        />
        <Stat
          label="Overdue"
          value={<span className={s.overdueAmount ? 'idash-bad' : ''}>{money(s.overdueAmount)}</span>}
          hint={
            s.overdue.length ? `${s.overdue.length} installments · ${s.overdueCustomers} customers` : 'Nothing overdue'
          }
        />
        <Stat
          label="Collected to date"
          value={money(s.collectedTotal)}
          hint={`${pct(s.collectionRate)} of ${money(s.collectedTotal + s.outstanding)} total book`}
        />
      </div>

      <div className="idash-grid">
        <section className="shop-card idash-panel idash-wide">
          <div className="shop-toolbar">
            <h2>Collections · last 5 months and next 6</h2>
            <div className="idash-legend">
              <i className="c-done" />
              Collected
              <i className="c-late" />
              Overdue
              <i className="c-sched" />
              Scheduled
            </div>
          </div>
          <div className="idash-bars" role="img" aria-label="Monthly installment collections and scheduled amounts">
            {s.months.map((m) => {
              const total = m.collected + m.late + m.scheduled;
              return (
                <div
                  key={m.key}
                  className={`idash-bar${m.current ? ' is-current' : ''}`}
                  title={`${m.date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}\nCollected ${money(m.collected)}\nOverdue ${money(m.late)}\nScheduled ${money(m.scheduled)}`}
                >
                  <span className="idash-bar-value">{total ? money(total).replace(/\.00$/, '') : ''}</span>
                  <div className="idash-bar-stack" style={{ height: `${(total / maxMonth) * 100}%` }}>
                    {m.scheduled > 0 && <b className="c-sched" style={{ flex: m.scheduled }} />}
                    {m.late > 0 && <b className="c-late" style={{ flex: m.late }} />}
                    {m.collected > 0 && <b className="c-done" style={{ flex: m.collected }} />}
                  </div>
                  <span className="idash-bar-label">{m.label}</span>
                </div>
              );
            })}
          </div>
          <p className="idash-note">
            This month: {money(s.monthCollected)} collected, {money(s.monthRemaining)} still due ({pct(s.monthProgress)}{' '}
            done).
          </p>
        </section>

        <section className="shop-card idash-panel">
          <div className="shop-toolbar">
            <h2>Profit</h2>
          </div>
          <div className="idash-profit">
            <div>
              <small>Expected total profit</small>
              <strong>{money(s.expectedProfit)}</strong>
            </div>
            <div
              className="idash-meter"
              aria-label={`Profit earned ${pct(s.expectedProfit ? s.earnedProfit / s.expectedProfit : 0)}`}
            >
              <i style={{ width: pct(s.expectedProfit ? s.earnedProfit / s.expectedProfit : 0) }} />
            </div>
            <dl>
              <div>
                <dt>Earned so far</dt>
                <dd className="idash-good">{money(s.earnedProfit)}</dd>
              </div>
              <div>
                <dt>Still to be realised</dt>
                <dd>{money(s.pendingProfit)}</dd>
              </div>
              <div>
                <dt>File charges</dt>
                <dd>{money(s.fileCharges)}</dd>
              </div>
              <div>
                <dt>Product margin</dt>
                <dd>{money(s.margin)}</dd>
              </div>
            </dl>
            <p className="idash-note">
              Profit = file charge + (selling price − cost price), earned in proportion to money collected.{' '}
              {s.unknownCost
                ? `${s.unknownCost} of ${s.plans} plans have no product cost price, so only their file charge is counted.`
                : ''}
            </p>
          </div>
        </section>

        <section className="shop-card idash-panel">
          <div className="shop-toolbar">
            <h2>Upcoming installments</h2>
            <small>
              {s.next30Count} in 30 days · {money(s.next30)}
            </small>
          </div>
          <ul className="idash-list">
            {s.upcoming.map((p) => {
              const e = emiOf(p),
                d = daysUntil(p);
              return (
                <li key={p.id}>
                  <div>
                    <strong>{e?.customer_name || 'Customer'}</strong>
                    <small>
                      {e?.product_name} · {p.payment_number}/{e?.total_emis}
                    </small>
                  </div>
                  <div className="idash-right">
                    <strong>{money(p.amount)}</strong>
                    <small>
                      {d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : `${formatDate(p.payment_date)} · in ${d}d`}
                    </small>
                  </div>
                </li>
              );
            })}
            {!s.upcoming.length && <li className="idash-empty">No upcoming installments.</li>}
          </ul>
        </section>

        <section className="shop-card idash-panel">
          <div className="shop-toolbar">
            <h2>Overdue aging</h2>
          </div>
          <div className="idash-aging">
            {s.aging.map((a) => (
              <div key={a.label}>
                <span>{a.label}</span>
                <div className="idash-track">
                  <i style={{ width: `${(a.amount / maxAge) * 100}%` }} />
                </div>
                <b>{money(a.amount)}</b>
                <small>{a.count}</small>
              </div>
            ))}
          </div>
          <h3 className="idash-sub">Largest overdue customers</h3>
          <ul className="idash-list">
            {s.topOverdue.map((c) => (
              <li key={c.name}>
                <div>
                  <strong>{c.name}</strong>
                  <small>
                    {c.count} missed · oldest {c.oldest}d late
                  </small>
                </div>
                <div className="idash-right">
                  <strong className="idash-bad">{money(c.amount)}</strong>
                </div>
              </li>
            ))}
            {!s.topOverdue.length && <li className="idash-empty">No overdue customers.</li>}
          </ul>
        </section>

        <section className="shop-card idash-panel">
          <div className="shop-toolbar">
            <h2>Plans</h2>
          </div>
          <dl className="idash-plans">
            <div>
              <dt>Total plans</dt>
              <dd>{s.plans}</dd>
            </div>
            <div>
              <dt>Ongoing</dt>
              <dd>{s.active}</dd>
            </div>
            <div>
              <dt>Completed</dt>
              <dd>{s.plans - s.active - s.defaulted}</dd>
            </div>
            <div>
              <dt>Defaulted</dt>
              <dd className={s.defaulted ? 'idash-bad' : ''}>{s.defaulted}</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
