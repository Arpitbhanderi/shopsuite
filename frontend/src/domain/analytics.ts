import type { EMI, Invoice, Payment, Product } from '../types/index';
import type { CustomerVisit } from '../data/shopData';
import { toDate } from '../utils/index';

// Sales and installment analytics. Pure functions over the records the app
// already loads, so every number on the Insights pages can be checked by a
// test (tools/verify-analytics.mjs) and nothing new is stored.
//
// Conventions shared with the older reports:
// - A sale is an invoice that is not deleted, not cancelled and not one of the
//   old EMI-generated invoices (emi_id). Net sales = total - returned_total.
// - Revenue for margins is the taxable value of each line (ex GST), as in
//   gstReports.profitReport; cost is the line's cost_price x quantity.
//   The "Installment file charge" line is finance income, not a product.
// - An installment plan's figures come from its payments (installments);
//   payments of deleted plans are ignored.

const DAY = 86400000;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round = (v: number) => Math.round(v * 100) / 100;
const pad = (n: number) => String(n).padStart(2, '0');
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const parseDay = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};
const addDays = (s: string, n: number) => {
  const d = parseDay(s);
  d.setDate(d.getDate() + n);
  return isoDay(d);
};
const dayOf = (value: unknown): string => {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = toDate(value);
  return d ? isoDay(d) : '';
};
const share = (part: number, whole: number) => (whole > 0 ? part / whole : 0);

// ---------- Periods ----------

export type PeriodKey = 'today' | '7d' | '30d' | 'month' | 'last-month' | 'fy' | 'last-fy' | 'all' | 'custom';
export interface Period {
  key: PeriodKey;
  from: string; // inclusive, YYYY-MM-DD; '' = from the first record
  to: string; // inclusive
  label: string;
}

/** The Indian financial year (1 April to 31 March) that a date falls in, by its starting year. */
export const fyStartYear = (d: Date) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);

export function periodPreset(key: PeriodKey, now = new Date()): Period {
  const today = isoDay(now);
  const y = now.getFullYear(),
    m = now.getMonth();
  switch (key) {
    case 'today':
      return { key, from: today, to: today, label: 'Today' };
    case '7d':
      return { key, from: addDays(today, -6), to: today, label: 'Last 7 days' };
    case '30d':
      return { key, from: addDays(today, -29), to: today, label: 'Last 30 days' };
    case 'last-month':
      return {
        key,
        from: isoDay(new Date(y, m - 1, 1)),
        to: isoDay(new Date(y, m, 0)),
        label: new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
      };
    case 'fy': {
      const s = fyStartYear(now);
      return { key, from: `${s}-04-01`, to: today, label: `FY ${s}-${String(s + 1).slice(2)} so far` };
    }
    case 'last-fy': {
      const s = fyStartYear(now) - 1;
      return { key, from: `${s}-04-01`, to: `${s + 1}-03-31`, label: `FY ${s}-${String(s + 1).slice(2)}` };
    }
    case 'all':
      return { key, from: '', to: today, label: 'All time' };
    case 'month':
    default:
      return {
        key: 'month',
        from: isoDay(new Date(y, m, 1)),
        to: today,
        label: now.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) + ' so far',
      };
  }
}

/** Days in a period, counting both ends. Null for an open start. */
export function periodDays(p: { from: string; to: string }) {
  if (!p.from || !p.to) return null;
  return Math.round((parseDay(p.to).getTime() - parseDay(p.from).getTime()) / DAY) + 1;
}

/** The period of the same length that ends the day before this one starts. */
export function previousPeriod(p: Period): Period | null {
  const days = periodDays(p);
  if (!days || days < 1) return null;
  if (p.key === 'month' || p.key === 'last-month') {
    // Month to date compares with the same days of the month before.
    const start = parseDay(p.from);
    const from = isoDay(new Date(start.getFullYear(), start.getMonth() - 1, 1));
    const lastOfPrev = new Date(start.getFullYear(), start.getMonth(), 0).getDate();
    const to = isoDay(new Date(start.getFullYear(), start.getMonth() - 1, Math.min(days, lastOfPrev)));
    return { key: 'custom', from, to, label: 'previous month' };
  }
  const to = addDays(p.from, -1);
  return { key: 'custom', from: addDays(to, -(days - 1)), to, label: `previous ${days} days` };
}

const inPeriod = (day: string, p: { from: string; to: string }) =>
  !!day && (!p.from || day >= p.from) && (!p.to || day <= p.to);

/** Change from before to now, as a fraction (0.12 = 12% up). Null when there is nothing to compare with. */
export const change = (now: number, before: number) => (before > 0 ? (now - before) / before : null);

// ---------- Sales ----------

export const SALE_TYPES: Record<string, string> = {
  cash: 'Paid at counter',
  credit: 'Khata credit',
  installment: 'Shop installments',
  bajaj: 'Finance company',
};

/** Invoices that count as sales. */
export function salesInvoices(invoices: Invoice[]) {
  return invoices.filter((i) => !i.deleted_at && !i.emi_id && i.status !== 'cancelled' && i.status !== 'draft');
}
export const netTotal = (i: Invoice) => Math.max(0, num(i.total) - num(i.returned_total));

interface Group {
  key: string;
  label: string;
  revenue: number;
  cost: number;
  quantity: number;
  sales: number;
  bills: number;
}
export interface GroupRow extends Group {
  profit: number;
  /** Profit as a share of revenue, 0 to 1; null when cost is unknown for every line. */
  margin: number | null;
  /** Share of all revenue in the period. */
  share: number;
  /** Lines in this group with no cost price recorded. */
  missingCost: number;
}

export function salesAnalytics(invoices: Invoice[], products: Product[], period: { from: string; to: string }) {
  const productById = new Map(products.map((p) => [p.id, p]));
  const rows = salesInvoices(invoices).filter((i) => inPeriod(String(i.issue_date || ''), period));
  const groups = {
    category: new Map<string, Group & { missing: number; costed: number }>(),
    product: new Map<string, Group & { missing: number; costed: number }>(),
    brand: new Map<string, Group & { missing: number; costed: number }>(),
  };
  const add = (
    map: (typeof groups)['category'],
    key: string,
    label: string,
    revenue: number,
    cost: number,
    quantity: number,
    costed: boolean,
  ) => {
    const g = map.get(key) || {
      key,
      label,
      revenue: 0,
      cost: 0,
      quantity: 0,
      sales: 0,
      bills: 0,
      missing: 0,
      costed: 0,
    };
    g.revenue += revenue;
    g.cost += cost;
    g.quantity += quantity;
    if (costed) g.costed++;
    else g.missing++;
    map.set(key, g);
  };

  const byDay = new Map<string, { sales: number; bills: number }>();
  const byType = new Map<string, { sales: number; bills: number }>();
  const byCustomer = new Map<string, { id: string; name: string; sales: number; bills: number }>();
  const weekday = Array.from({ length: 7 }, () => ({ sales: 0, bills: 0, days: new Set<string>() }));
  let sales = 0,
    bills = 0,
    collected = 0,
    due = 0,
    tax = 0,
    discount = 0,
    revenue = 0,
    cost = 0,
    costedRevenue = 0,
    missingCost = 0,
    returnCount = 0,
    returned = 0;

  for (const inv of rows) {
    const net = netTotal(inv);
    const ratio = num(inv.total) > 0 ? net / num(inv.total) : 0;
    const day = String(inv.issue_date).slice(0, 10);
    const fullyReturned = !!inv.returned_at && net <= 0;
    if (num(inv.returned_total) > 0) {
      returnCount++;
      returned += num(inv.returned_total);
    }
    sales += net;
    if (!fullyReturned) bills++;
    collected += num(inv.paid_amount);
    due += Math.max(0, num(inv.remaining_amount));
    tax += num(inv.tax_total) * ratio;
    discount += num(inv.discount);
    const d = byDay.get(day) || { sales: 0, bills: 0 };
    d.sales += net;
    d.bills += fullyReturned ? 0 : 1;
    byDay.set(day, d);
    const type = SALE_TYPES[inv.sale_type || ''] ? String(inv.sale_type) : 'cash';
    const t = byType.get(type) || { sales: 0, bills: 0 };
    t.sales += net;
    t.bills += fullyReturned ? 0 : 1;
    byType.set(type, t);
    if (inv.customer_id) {
      const c = byCustomer.get(inv.customer_id) || {
        id: inv.customer_id,
        name: inv.customer_name || 'Customer',
        sales: 0,
        bills: 0,
      };
      c.sales += net;
      c.bills += fullyReturned ? 0 : 1;
      byCustomer.set(inv.customer_id, c);
    }
    const w = weekday[parseDay(day).getDay()];
    w.sales += net;
    w.bills += fullyReturned ? 0 : 1;
    w.days.add(day);

    for (const line of inv.lines || []) {
      if (line.description === 'Installment file charge' && !line.product_id) continue;
      const lineRevenue = num((line as any).taxable_amount ?? line.line_total) * ratio;
      const quantity = num(line.quantity) * ratio;
      const unitCost = num((line as any).cost_price);
      const costed = unitCost > 0;
      const lineCost = unitCost * quantity;
      revenue += lineRevenue;
      if (costed) {
        cost += lineCost;
        costedRevenue += lineRevenue;
      } else missingCost++;
      const product = line.product_id ? productById.get(line.product_id) : undefined;
      const category = line.product_id ? product?.category || 'Uncategorised' : 'Not from catalogue';
      add(groups.category, category, category, lineRevenue, lineCost, quantity, costed);
      const brand = product?.brand || (line.product_id ? 'No brand' : 'Not from catalogue');
      add(groups.brand, brand, brand, lineRevenue, lineCost, quantity, costed);
      const pkey = line.product_id || `text:${line.description}`;
      add(groups.product, pkey, product?.name || line.description || 'Item', lineRevenue, lineCost, quantity, costed);
    }
  }

  const finish = (map: (typeof groups)['category']): GroupRow[] =>
    [...map.values()]
      .map((g) => ({
        key: g.key,
        label: g.label,
        revenue: round(g.revenue),
        cost: round(g.cost),
        quantity: round(g.quantity),
        sales: 0,
        bills: 0,
        profit: round(g.revenue - g.cost),
        margin: g.costed ? (g.revenue > 0 ? round(((g.revenue - g.cost) / g.revenue) * 10000) / 10000 : 0) : null,
        share: share(g.revenue, revenue),
        missingCost: g.missing,
      }))
      .sort((a, b) => b.revenue - a.revenue);

  // Every day of the period, zero days included, so gaps show as gaps.
  const days: Array<{ date: string; sales: number; bills: number }> = [];
  const first = period.from || [...byDay.keys()].sort()[0];
  const span = first && period.to ? periodDays({ from: first, to: period.to }) || 0 : 0;
  if (first && span > 0 && span <= 366)
    for (let i = 0; i < span; i++) {
      const date = addDays(first, i);
      const d = byDay.get(date);
      days.push({ date, sales: round(d?.sales || 0), bills: d?.bills || 0 });
    }

  const profit = costedRevenue - cost;
  return {
    bills,
    sales: round(sales),
    collected: round(collected),
    due: round(due),
    tax: round(tax),
    discount: round(discount),
    revenue: round(revenue),
    cost: round(cost),
    /** Gross profit on the lines that have a cost price. */
    profit: round(profit),
    /** Margin on costed lines only, 0 to 1. */
    margin: costedRevenue > 0 ? profit / costedRevenue : null,
    /** Share of revenue whose cost is known; below 1 the profit is understated. */
    costCoverage: share(costedRevenue, revenue),
    missingCost,
    averageBill: bills ? round(sales / bills) : 0,
    returns: { count: returnCount, amount: round(returned), rate: share(returned, sales + returned) },
    days,
    saleTypes: Object.keys(SALE_TYPES)
      .map((key) => ({
        key,
        label: SALE_TYPES[key],
        sales: round(byType.get(key)?.sales || 0),
        bills: byType.get(key)?.bills || 0,
      }))
      .map((t) => ({ ...t, share: share(t.sales, sales) })),
    weekdays: weekday.map((w, i) => ({
      day: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][i],
      sales: round(w.sales),
      bills: w.bills,
      /** Average sales on the days of this weekday that had a sale. */
      average: w.days.size ? round(w.sales / w.days.size) : 0,
    })),
    categories: finish(groups.category),
    brands: finish(groups.brand),
    products: finish(groups.product),
    customers: [...byCustomer.values()].map((c) => ({ ...c, sales: round(c.sales) })).sort((a, b) => b.sales - a.sales),
  };
}

/** Net sales and gross profit for each of the last `count` calendar months ending with `now`. */
export function monthlySales(invoices: Invoice[], now = new Date(), count = 12) {
  const months = Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (count - 1) + i, 1);
    const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    return {
      key,
      label: d.toLocaleDateString('en-IN', { month: 'short' }),
      year: d.getFullYear(),
      sales: 0,
      profit: 0,
      bills: 0,
      current: i === count - 1,
    };
  });
  const index = new Map(months.map((m, i) => [m.key, i]));
  for (const inv of salesInvoices(invoices)) {
    const i = index.get(String(inv.issue_date || '').slice(0, 7));
    if (i === undefined) continue;
    const m = months[i];
    const net = netTotal(inv);
    const ratio = num(inv.total) > 0 ? net / num(inv.total) : 0;
    m.sales += net;
    if (!(inv.returned_at && net <= 0)) m.bills++;
    for (const line of inv.lines || []) {
      if (line.description === 'Installment file charge' && !line.product_id) continue;
      const unit = num((line as any).cost_price);
      if (unit <= 0) continue;
      m.profit += (num((line as any).taxable_amount ?? line.line_total) - unit * num(line.quantity)) * ratio;
    }
  }
  return months.map((m) => ({ ...m, sales: round(m.sales), profit: round(m.profit) }));
}

/** Products in stock that have not sold for `days` days (or never), with the money tied up in them at cost. */
export function slowStock(invoices: Invoice[], products: Product[], days = 90, now = new Date()) {
  const last = new Map<string, string>();
  for (const inv of salesInvoices(invoices))
    for (const line of inv.lines || []) {
      if (!line.product_id) continue;
      const day = String(inv.issue_date || '');
      if (day > (last.get(line.product_id) || '')) last.set(line.product_id, day);
    }
  const cutoff = isoDay(new Date(startOfDay(now).getTime() - days * DAY));
  return products
    .filter((p: any) => !p.deleted_at && num(p.stock) > 0)
    .map((p) => {
      const lastSold = last.get(p.id) || '';
      return {
        id: p.id,
        name: p.name,
        category: p.category || 'Uncategorised',
        stock: num(p.stock),
        unit: p.unit || 'Nos',
        value: round(num(p.stock) * num(p.cost_price)),
        lastSold,
        idleDays: lastSold ? Math.round((startOfDay(now).getTime() - parseDay(lastSold).getTime()) / DAY) : null,
      };
    })
    .filter((p) => !p.lastSold || p.lastSold < cutoff)
    .sort((a, b) => b.value - a.value);
}

// ---------- Installments (EMI) ----------

const receivedDay = (p: Payment) => dayOf(p.received_at) || dayOf(p.recorded_at) || '';
const dueDay = (p: Payment) => dayOf(p.payment_date);
const lateBy = (p: Payment, today: string) => {
  const due = dueDay(p);
  if (!due || p.status !== 'Remaining' || due >= today) return 0;
  return Math.round((parseDay(today).getTime() - parseDay(due).getTime()) / DAY);
};

export const AGING = [
  { key: '1-30', label: '1 to 30 days', min: 1, max: 30 },
  { key: '31-60', label: '31 to 60 days', min: 31, max: 60 },
  { key: '61-90', label: '61 to 90 days', min: 61, max: 90 },
  { key: '90+', label: 'Over 90 days', min: 91, max: Infinity },
];

export interface PlanRisk {
  plan: EMI;
  overdueAmount: number;
  overdueCount: number;
  oldestDays: number;
  outstanding: number;
}

export function emiAnalytics(emis: EMI[], payments: Payment[], visits: CustomerVisit[] = [], now = new Date()) {
  const today = isoDay(now);
  const planById = new Map(emis.map((e) => [e.id, e]));
  const live = payments.filter((p) => planById.has(p.emi_id));
  const byPlan = new Map<string, Payment[]>();
  for (const p of live) byPlan.set(p.emi_id, [...(byPlan.get(p.emi_id) || []), p]);
  const unpaid = live.filter((p) => p.status === 'Remaining');
  const paid = live.filter((p) => p.status === 'Done');
  const sum = (xs: Payment[]) => round(xs.reduce((n, p) => n + num(p.amount), 0));
  const overdue = unpaid.filter((p) => lateBy(p, today) > 0);

  // Plan counts
  const status = (s: string) => emis.filter((e) => e.subscription_status === s);
  const defaulted = status('Defaulted');
  const ongoing = status('Ongoing');

  // Book
  const downPayments = round(emis.reduce((n, e) => n + num(e.down_payment), 0));
  const collectedInstallments = sum(paid);
  const outstanding = sum(unpaid);
  const scheduledTotal = round(collectedInstallments + outstanding);

  // Aging of overdue installments
  const aging = AGING.map((b) => {
    const list = overdue.filter((p) => {
      const d = lateBy(p, today);
      return d >= b.min && d <= b.max;
    });
    return {
      ...b,
      max: b.max === Infinity ? null : b.max,
      count: list.length,
      amount: sum(list),
      share: share(sum(list), sum(overdue)),
    };
  });

  // Plans at risk: two or more installments overdue, or one more than 60 days late, and not already marked defaulted.
  const risk: PlanRisk[] = [];
  for (const plan of emis) {
    const list = byPlan.get(plan.id) || [];
    const late = list.filter((p) => lateBy(p, today) > 0);
    if (!late.length) continue;
    const oldestDays = Math.max(...late.map((p) => lateBy(p, today)));
    risk.push({
      plan,
      overdueAmount: sum(late),
      overdueCount: late.length,
      oldestDays,
      outstanding: sum(list.filter((p) => p.status === 'Remaining')),
    });
  }
  risk.sort((a, b) => b.overdueAmount - a.overdueAmount || b.oldestDays - a.oldestDays);
  const atRisk = risk.filter(
    (r) => r.plan.subscription_status !== 'Defaulted' && (r.overdueCount >= 2 || r.oldestDays > 60),
  );

  // Overdue by customer
  const byCustomer = new Map<
    string,
    { id: string; name: string; amount: number; count: number; oldestDays: number; plans: number }
  >();
  for (const r of risk) {
    const id = r.plan.customer_id;
    const c = byCustomer.get(id) || {
      id,
      name: r.plan.customer_name || 'Customer',
      amount: 0,
      count: 0,
      oldestDays: 0,
      plans: 0,
    };
    c.amount = round(c.amount + r.overdueAmount);
    c.count += r.overdueCount;
    c.plans += 1;
    c.oldestDays = Math.max(c.oldestDays, r.oldestDays);
    byCustomer.set(id, c);
  }

  // This month: what fell due, and how much of it is already paid (collection efficiency).
  const monthStart = today.slice(0, 8) + '01';
  const monthEnd = isoDay(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  const dueThisMonth = live.filter((p) => {
    const d = dueDay(p);
    return d >= monthStart && d <= today;
  });
  const dueRestOfMonth = unpaid.filter((p) => {
    const d = dueDay(p);
    return d > today && d <= monthEnd;
  });
  const collectedThisMonth = paid.filter((p) => {
    const d = receivedDay(p) || dueDay(p);
    return d >= monthStart && d <= today;
  });

  // The last 12 months: what was scheduled (by due date) and what came in (by the day it was received).
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
    return {
      key: `${d.getFullYear()}-${pad(d.getMonth() + 1)}`,
      label: d.toLocaleDateString('en-IN', { month: 'short' }),
      due: 0,
      collected: 0,
      paidOfDue: 0,
      current: i === 11,
    };
  });
  const monthIndex = new Map(months.map((m, i) => [m.key, i]));
  for (const p of live) {
    const due = dueDay(p);
    const dm = monthIndex.get(due.slice(0, 7));
    if (dm !== undefined) {
      months[dm].due += num(p.amount);
      if (p.status === 'Done') months[dm].paidOfDue += num(p.amount);
    }
    if (p.status === 'Done') {
      const rm = monthIndex.get((receivedDay(p) || due).slice(0, 7));
      if (rm !== undefined) months[rm].collected += num(p.amount);
    }
  }

  // The next 12 weeks of dues, starting today, split by who collects.
  const autopayPlan = (plan?: EMI) =>
    !!plan?.razorpay?.subscription_id &&
    ['created', 'authenticated', 'active', 'pending', 'halted', 'paused'].includes(plan.razorpay.status || '');
  const weeks = Array.from({ length: 12 }, (_, i) => {
    const from = addDays(today, i * 7);
    return { from, to: addDays(from, 6), amount: 0, count: 0, autopay: 0 };
  });
  for (const p of unpaid) {
    const d = dueDay(p);
    if (!d || d < today) continue;
    const i = Math.floor((parseDay(d).getTime() - parseDay(today).getTime()) / (7 * DAY));
    if (i < 0 || i >= weeks.length) continue;
    weeks[i].amount += num(p.amount);
    weeks[i].count += 1;
    if (autopayPlan(planById.get(p.emi_id))) weeks[i].autopay += num(p.amount);
  }
  const within = (days: number) =>
    sum(
      unpaid.filter((p) => {
        const d = dueDay(p);
        return d >= today && d <= addDays(today, days - 1);
      }),
    );

  // How installments are paid (all paid installments, and this month).
  const modeOf = (p: Payment) => {
    const m = String(p.mode || '').trim();
    if (!m) return 'Not recorded';
    if (/razorpay|autopay/i.test(m)) return 'AutoPay / Razorpay';
    if (/upi|gpay|phonepe|paytm/i.test(m)) return 'UPI';
    if (/cash/i.test(m)) return 'Cash';
    if (/cheque|check/i.test(m)) return 'Cheque';
    if (/bank|neft|imps|rtgs|transfer/i.test(m)) return 'Bank transfer';
    return m;
  };
  const modes = new Map<string, { mode: string; amount: number; count: number }>();
  for (const p of paid) {
    const k = modeOf(p);
    const r = modes.get(k) || { mode: k, amount: 0, count: 0 };
    r.amount += num(p.amount);
    r.count += 1;
    modes.set(k, r);
  }

  // Timeliness of paid installments that have a received date.
  let lateSum = 0,
    timed = 0,
    onTime = 0;
  for (const p of paid) {
    const r = dayOf(p.received_at);
    const d = dueDay(p);
    if (!r || !d) continue;
    const late = Math.round((parseDay(r).getTime() - parseDay(d).getTime()) / DAY);
    timed++;
    if (late <= 0) onTime++;
    else lateSum += late;
  }

  // Late fees
  const fee = (s: string) =>
    round(live.filter((p) => p.late_fee_status === s).reduce((n, p) => n + num(p.late_fee), 0));

  // Promises to pay recorded on visits: kept when the customer paid an installment of any of their plans
  // between the visit and the promised date.
  const plansOf = new Map<string, string[]>();
  for (const e of emis) plansOf.set(e.customer_id, [...(plansOf.get(e.customer_id) || []), e.id]);
  let kept = 0,
    broken = 0,
    waiting = 0;
  for (const v of visits) {
    if (v.status !== 'Done' || !v.promise_date) continue;
    const from = dayOf(v.done_at) || v.planned_date;
    const ids = new Set(plansOf.get(v.customer_id) || []);
    const paidInWindow = paid.some((p) => {
      if (!ids.has(p.emi_id)) return false;
      const r = receivedDay(p);
      return r && r >= from && r <= v.promise_date!;
    });
    if (paidInWindow) kept++;
    else if (v.promise_date >= today) waiting++;
    else broken++;
  }

  // Plans whose last installment falls in the next 60 days.
  const finishing = ongoing
    .map((plan) => {
      const list = (byPlan.get(plan.id) || []).filter((p) => p.status === 'Remaining');
      const sorted = list.map(dueDay).filter(Boolean).sort();
      const last = sorted[sorted.length - 1] || '';
      return { plan, last, remaining: sum(list), left: list.length };
    })
    .filter((x) => x.left > 0 && x.last >= today && x.last <= addDays(today, 59))
    .sort((a, b) => a.last.localeCompare(b.last));

  // New plans opened per month (by start date), with the amount financed.
  const opened = months.map((m) => ({ key: m.key, label: m.label, count: 0, financed: 0 }));
  for (const e of emis) {
    const k = (dayOf(e.created_at) || dayOf(e.emi_start_date)).slice(0, 7);
    const i = monthIndex.get(k);
    if (i === undefined) continue;
    opened[i].count += 1;
    opened[i].financed += num(e.amount) || num(e.emi_amount) * num(e.total_emis);
  }

  const defaultedOutstanding = round(
    defaulted.reduce((n, e) => n + sum((byPlan.get(e.id) || []).filter((p) => p.status === 'Remaining')), 0),
  );
  const dueSoFar = sum(dueThisMonth);
  const paidOfDueSoFar = sum(dueThisMonth.filter((p) => p.status === 'Done'));

  return {
    today,
    plans: {
      total: emis.length,
      ongoing: ongoing.length,
      completed: status('Completed').length,
      defaulted: defaulted.length,
    },
    book: {
      downPayments,
      collectedInstallments,
      collected: round(downPayments + collectedInstallments),
      outstanding,
      scheduledTotal,
      /** Share of all scheduled installments already paid. */
      progress: share(collectedInstallments, scheduledTotal),
    },
    overdue: {
      amount: sum(overdue),
      count: overdue.length,
      customers: byCustomer.size,
      plans: risk.length,
      /** Share of what is still owed that is already late. */
      shareOfOutstanding: share(sum(overdue), outstanding),
    },
    aging,
    atRisk,
    topCustomers: [...byCustomer.values()].sort((a, b) => b.amount - a.amount),
    defaults: {
      plans: defaulted.length,
      outstanding: defaultedOutstanding,
      /** Defaulted plans as a share of all plans. */
      rate: share(defaulted.length, emis.length),
    },
    month: {
      dueSoFar,
      paidOfDueSoFar,
      /** Of the installments due from the 1st to today, the share already paid. */
      efficiency: dueSoFar > 0 ? paidOfDueSoFar / dueSoFar : null,
      collected: sum(collectedThisMonth),
      stillToCome: sum(dueRestOfMonth),
    },
    months: months.map((m) => ({
      ...m,
      due: round(m.due),
      collected: round(m.collected),
      paidOfDue: round(m.paidOfDue),
      efficiency: m.due > 0 ? m.paidOfDue / m.due : null,
    })),
    forecast: {
      weeks: weeks.map((w) => ({ ...w, amount: round(w.amount), autopay: round(w.autopay) })),
      next7: within(7),
      next30: within(30),
      next90: within(90),
      dueToday: sum(unpaid.filter((p) => dueDay(p) === today)),
    },
    modes: [...modes.values()]
      .map((m) => ({ ...m, amount: round(m.amount), share: share(m.amount, collectedInstallments) }))
      .sort((a, b) => b.amount - a.amount),
    timeliness: {
      measured: timed,
      onTimeRate: timed ? onTime / timed : null,
      /** Average days late, over the installments that were paid late. */
      averageDaysLate: timed - onTime > 0 ? round(lateSum / (timed - onTime)) : 0,
    },
    lateFees: { due: fee('due'), paid: fee('paid'), waived: fee('waived') },
    promises: { kept, broken, waiting, keptRate: kept + broken > 0 ? kept / (kept + broken) : null },
    finishing,
    opened: opened.map((o) => ({ ...o, financed: round(o.financed) })),
  };
}
