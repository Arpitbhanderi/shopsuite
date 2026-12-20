// Checks the maths behind the Insights pages (frontend/src/domain/analytics.ts)
// on small hand-made records. No shop data, no network.
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['frontend/src/domain/analytics.ts'], write: false, bundle: true, format: 'esm' });
const A = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} != ${expected}`);

// Sunday 20 December 2026, midday, local time.
const now = new Date(2026, 11, 20, 12);

// ---------- Periods ----------
assert.deepEqual(
  [A.periodPreset('today', now).from, A.periodPreset('7d', now).from, A.periodPreset('30d', now).from],
  ['2026-12-20', '2026-12-14', '2026-11-21'],
);
assert.equal(A.periodPreset('month', now).from, '2026-12-01');
assert.deepEqual([A.periodPreset('last-month', now).from, A.periodPreset('last-month', now).to], ['2026-11-01', '2026-11-30']);
assert.deepEqual([A.periodPreset('fy', now).from, A.periodPreset('fy', now).to], ['2026-04-01', '2026-12-20']);
assert.equal(A.periodPreset('fy', new Date(2027, 1, 10)).from, '2026-04-01', 'February belongs to the FY that started in April');
assert.deepEqual([A.periodPreset('last-fy', now).from, A.periodPreset('last-fy', now).to], ['2025-04-01', '2026-03-31']);
assert.equal(A.periodDays({ from: '2026-12-14', to: '2026-12-20' }), 7);
assert.equal(A.periodDays({ from: '', to: '2026-12-20' }), null);
const prev7 = A.previousPeriod(A.periodPreset('7d', now));
assert.deepEqual([prev7.from, prev7.to], ['2026-12-07', '2026-12-13']);
// Month to date (20 days) compares with the first 20 days of the month before.
const prevMonth = A.previousPeriod(A.periodPreset('month', now));
assert.deepEqual([prevMonth.from, prevMonth.to], ['2026-11-01', '2026-11-20']);
// 31 March to date compares with February, capped at its last day.
const prevMar = A.previousPeriod({ key: 'month', from: '2027-03-01', to: '2027-03-31', label: '' });
assert.deepEqual([prevMar.from, prevMar.to], ['2027-02-01', '2027-02-28']);
assert.equal(A.previousPeriod(A.periodPreset('all', now)), null);
assert.equal(A.change(120, 100), 0.2);
assert.equal(A.change(50, 0), null);

// ---------- Sales ----------
const products = [
  { id: 'fan', name: 'Ceiling fan', price: 2000, cost_price: 1500, category: 'Fans', brand: 'Breeze', stock: 4 },
  { id: 'bulb', name: 'LED bulb 9W', price: 100, cost_price: 60, category: 'Lighting', brand: 'Glow', stock: 50 },
  { id: 'wire', name: 'Copper wire 90m', price: 1800, cost_price: 0, category: 'Wire', brand: 'Coil', stock: 3 },
  { id: 'iron', name: 'Steam iron', price: 1200, cost_price: 900, category: 'Appliances', brand: 'Press', stock: 2 },
];
const line = (product_id, quantity, rate, cost_price, extra = {}) => ({
  product_id, description: products.find((p) => p.id === product_id)?.name || 'Item', quantity, rate,
  discount: 0, gst_rate: 0, line_total: quantity * rate, taxable_amount: quantity * rate, cost_price, ...extra,
});
const inv = (id, issue_date, lines, extra = {}) => {
  const total = lines.reduce((n, l) => n + l.line_total, 0);
  return { id, number: id, issue_date, status: 'issued', subtotal: total, discount: 0, tax_total: 0, total, paid_amount: total, remaining_amount: 0, lines, ...extra };
};
const invoices = [
  inv('A', '2026-12-14', [line('fan', 1, 2000, 1500), line('bulb', 10, 100, 60)], { customer_id: 'c1', customer_name: 'Sample Customer One' }),
  inv('B', '2026-12-15', [line('wire', 1, 1800, 0)], { sale_type: 'credit', paid_amount: 800, remaining_amount: 1000, customer_id: 'c2', customer_name: 'Sample Customer Two' }),
  // Half of this bill was returned: counts as 1000 net, and half its cost.
  inv('C', '2026-12-20', [line('fan', 1, 2000, 1500)], { returned_total: 1000, customer_id: 'c1', customer_name: 'Sample Customer One' }),
  // Fully returned: no net sales, no bill.
  inv('D', '2026-12-16', [line('bulb', 5, 100, 60)], { returned_total: 500, returned_at: '2026-12-17' }),
  // Excluded: deleted, cancelled, old EMI invoice, draft, outside the period.
  inv('E', '2026-12-16', [line('fan', 9, 2000, 1500)], { deleted_at: '2026-12-16' }),
  inv('F', '2026-12-16', [line('fan', 9, 2000, 1500)], { status: 'cancelled' }),
  inv('G', '2026-12-16', [line('fan', 9, 2000, 1500)], { emi_id: 'old' }),
  inv('H', '2026-12-16', [line('fan', 9, 2000, 1500)], { status: 'draft' }),
  inv('I', '2026-11-30', [line('iron', 1, 1200, 900)], { sale_type: 'installment' }),
  // The file charge line is finance income, not a product.
  inv('J', '2026-12-18', [line('iron', 1, 1200, 900), { description: 'Installment file charge', quantity: 1, rate: 300, line_total: 300, taxable_amount: 300, discount: 0, gst_rate: 0 }], { sale_type: 'installment' }),
];
const s = A.salesAnalytics(invoices, products, { from: '2026-12-14', to: '2026-12-20' });
assert.equal(s.bills, 4, 'A, B, C, J count; D was fully returned');
assert.equal(s.sales, 3000 + 1800 + 1000 + 0 + 1500);
assert.equal(s.collected, 3000 + 800 + 2000 + 500 + 1500);
assert.equal(s.due, 1000);
assert.equal(s.averageBill, 1825);
// Revenue ex file charge: A 3000, B 1800, C 1000 (half), D 0, J 1200.
assert.equal(s.revenue, 7000);
// Cost on costed lines: A 1500 + 600, C 750, J 900. The wire has no cost.
assert.equal(s.cost, 3750);
assert.equal(s.profit, 5200 - 3750, 'profit counts only lines with a cost');
near(s.margin, 1450 / 5200, 'margin on costed revenue');
near(s.costCoverage, 5200 / 7000, 'cost coverage');
assert.equal(s.missingCost, 1);
assert.deepEqual([s.returns.count, s.returns.amount], [2, 1500]);
near(s.returns.rate, 1500 / (7300 + 1500), 'return rate');
assert.equal(s.days.length, 7, 'every day of the period, zero days included');
assert.deepEqual(s.days.map((d) => d.sales), [3000, 1800, 0, 0, 1500, 0, 1000]);
const types = Object.fromEntries(s.saleTypes.map((t) => [t.key, t.sales]));
assert.deepEqual(types, { cash: 4000, credit: 1800, installment: 1500, bajaj: 0 });
const cats = Object.fromEntries(s.categories.map((c) => [c.key, c]));
assert.equal(cats.Fans.revenue, 3000);
assert.equal(cats.Fans.profit, 750);
near(cats.Fans.margin, 0.25, 'fan margin');
assert.equal(cats.Wire.margin, null, 'no cost known: margin unknown, not 100%');
assert.equal(cats.Wire.missingCost, 1);
near(s.categories.reduce((n, c) => n + c.share, 0), 1, 'category shares add to 1');
assert.equal(s.categories[0].key, 'Fans', 'sorted by revenue');
assert.equal(s.products.find((p) => p.key === 'fan').quantity, 1.5);
assert.equal(s.brands.find((b) => b.key === 'Breeze').revenue, 3000);
assert.deepEqual(s.customers.map((c) => [c.id, c.sales, c.bills]), [['c1', 4000, 2], ['c2', 1800, 1]]);
const sunday = s.weekdays.find((w) => w.day === 'Sunday');
assert.deepEqual([sunday.sales, sunday.average], [1000, 1000], '14 Dec is a Monday; 20 Dec is the only Sunday');
// An empty period gives zeros and no division by zero.
const empty = A.salesAnalytics(invoices, products, { from: '2030-01-01', to: '2030-01-07' });
assert.deepEqual([empty.sales, empty.bills, empty.averageBill, empty.margin, empty.returns.rate], [0, 0, 0, null, 0]);

const months = A.monthlySales(invoices, now, 3);
assert.deepEqual(months.map((m) => m.key), ['2026-10', '2026-11', '2026-12']);
assert.equal(months[1].sales, 1200);
assert.equal(months[2].sales, 7300);
assert.equal(months[2].profit, 1450);
assert.ok(months[2].current);

const slow = A.slowStock(invoices, products, 30, now);
assert.deepEqual(slow, [], 'everything here sold within 30 days');
const slow1 = A.slowStock(invoices, products, 1, new Date(2026, 11, 31));
assert.deepEqual(slow1.map((p) => p.id), ['fan', 'bulb', 'iron', 'wire'], 'sorted by money tied up at cost');
assert.ok(slow1.every((p) => p.idleDays >= 1));
assert.equal(A.slowStock(invoices, [...products, { id: 'new', name: 'Never sold', stock: 1, cost_price: 10 }], 90, now).find((p) => p.id === 'new').lastSold, '');

// ---------- Installments ----------
const plan = (id, customer_id, extra = {}) => ({
  id, customer_id, customer_name: `Sample ${customer_id}`, product_name: 'Sample TV', product_price: 30000, file_charge: 500,
  total: 30500, down_payment: 5000, amount: 25500, emi_amount: 2550, total_emis: 10, emi_start_date: '2026-06-05',
  subscription_status: 'Ongoing', created_at: '2026-06-01T10:00:00Z', ...extra,
});
const pay = (id, emi_id, n, due, status, extra = {}) => ({ id, emi_id, payment_number: n, amount: 1000, payment_date: due, status, ...extra });
const emis = [
  plan('p1', 'k1'),
  plan('p2', 'k2', { subscription_status: 'Defaulted', created_at: '2026-01-10T10:00:00Z' }),
  plan('p3', 'k3', { razorpay: { subscription_id: 'sub_x', status: 'active' }, created_at: '2026-12-02T10:00:00Z' }),
];
const payments = [
  // p1: one paid on time, one paid 5 days late, one 10 days overdue, one 45 days overdue, one due later this month.
  pay('a1', 'p1', 1, '2026-10-05', 'Done', { received_at: '2026-10-05', mode: 'Cash' }),
  pay('a2', 'p1', 2, '2026-11-05', 'Done', { received_at: '2026-11-10', mode: 'UPI' }),
  pay('a3', 'p1', 3, '2026-12-10', 'Remaining'),
  pay('a4', 'p1', 4, '2026-11-05', 'Remaining', { payment_number: 4 }),
  pay('a5', 'p1', 5, '2026-12-28', 'Remaining'),
  // p2 (defaulted): 100 days overdue.
  pay('b1', 'p2', 1, '2026-09-11', 'Remaining'),
  // p3: AutoPay, paid this month, and the next one due in 9 days.
  pay('c1', 'p3', 1, '2026-12-02', 'Done', { received_at: '2026-12-02', mode: 'Razorpay AutoPay' }),
  pay('c2', 'p3', 2, '2026-12-29', 'Remaining', { late_fee: 100, late_fee_status: 'due' }),
  // A payment of a deleted plan is ignored.
  pay('z1', 'gone', 1, '2026-12-01', 'Remaining'),
];
const visits = [
  { id: 'v1', customer_id: 'k1', customer_name: 'Sample k1', purpose: 'EMI collection', planned_date: '2026-11-08', status: 'Done', done_at: '2026-11-08T11:00:00Z', promise_date: '2026-11-12' },
  { id: 'v2', customer_id: 'k2', customer_name: 'Sample k2', purpose: 'EMI collection', planned_date: '2026-12-01', status: 'Done', done_at: '2026-12-01T11:00:00Z', promise_date: '2026-12-05' },
  { id: 'v3', customer_id: 'k3', customer_name: 'Sample k3', purpose: 'EMI collection', planned_date: '2026-12-19', status: 'Done', done_at: '2026-12-19T11:00:00Z', promise_date: '2026-12-24' },
];
const e = A.emiAnalytics(emis, payments, visits, now);
assert.deepEqual(e.plans, { total: 3, ongoing: 2, completed: 0, defaulted: 1 });
assert.equal(e.book.collectedInstallments, 3000);
assert.equal(e.book.downPayments, 15000);
assert.equal(e.book.outstanding, 5000, 'deleted plan payment ignored');
near(e.book.progress, 3000 / 8000, 'book progress');
assert.equal(e.overdue.amount, 3000, 'a3, a4, b1 are late; a5 and c2 are not due yet');
assert.equal(e.overdue.count, 3);
assert.equal(e.overdue.customers, 2);
near(e.overdue.shareOfOutstanding, 0.6, 'overdue share');
const aging = Object.fromEntries(e.aging.map((b) => [b.key, b.amount]));
assert.deepEqual(aging, { '1-30': 1000, '31-60': 1000, '61-90': 0, '90+': 1000 });
assert.deepEqual(e.atRisk.map((r) => r.plan.id), ['p1'], 'p1 has two late installments; p2 is already defaulted');
assert.equal(e.atRisk[0].oldestDays, 45);
assert.deepEqual(e.topCustomers.map((c) => [c.id, c.amount]), [['k1', 2000], ['k2', 1000]]);
assert.deepEqual([e.defaults.plans, e.defaults.outstanding], [1, 1000]);
near(e.defaults.rate, 1 / 3, 'default rate');
// Due from 1 to 20 December: a3 (unpaid) and c1 (paid) -> 50% collected.
assert.deepEqual([e.month.dueSoFar, e.month.paidOfDueSoFar, e.month.collected, e.month.stillToCome], [2000, 1000, 1000, 2000]);
near(e.month.efficiency, 0.5, 'collection efficiency');
const nov = e.months.find((m) => m.key === '2026-11');
assert.deepEqual([nov.due, nov.collected, nov.paidOfDue], [2000, 1000, 1000]);
assert.equal(e.months.at(-1).key, '2026-12');
assert.equal(e.forecast.next7, 0);
assert.equal(e.forecast.next30, 2000);
assert.equal(e.forecast.weeks[1].amount, 2000, '28 and 29 Dec fall in the second week from today');
assert.equal(e.forecast.weeks[1].autopay, 1000, 'c2 belongs to an AutoPay plan');
const modes = Object.fromEntries(e.modes.map((m) => [m.mode, m.amount]));
assert.deepEqual(modes, { Cash: 1000, UPI: 1000, 'AutoPay / Razorpay': 1000 });
assert.deepEqual([e.timeliness.measured, e.timeliness.averageDaysLate], [3, 5]);
near(e.timeliness.onTimeRate, 2 / 3, 'on-time rate');
assert.deepEqual(e.lateFees, { due: 100, paid: 0, waived: 0 });
// v1: k1 paid on 10 Nov within the promise -> kept. v2: k2 paid nothing -> broken. v3: promise date still ahead -> waiting.
assert.deepEqual([e.promises.kept, e.promises.broken, e.promises.waiting], [1, 1, 1]);
near(e.promises.keptRate, 0.5, 'promise kept rate');
assert.deepEqual(e.finishing.map((f) => f.plan.id), ['p1', 'p3'], 'p1 ends 28 Dec, p3 ends 29 Dec');
const dec = e.opened.find((o) => o.key === '2026-12');
assert.deepEqual([dec.count, dec.financed], [1, 25500]);
// No plans at all.
const none = A.emiAnalytics([], [], [], now);
assert.deepEqual([none.book.outstanding, none.month.efficiency, none.promises.keptRate, none.defaults.rate], [0, null, null, 0]);

console.log('PASS: periods and comparisons, net sales after returns, costed margins, category/brand/product shares, sale types, weekdays, slow stock, installment book, aging, plans at risk, collection efficiency, forecast, payment modes, timeliness, late fees and promises.');
