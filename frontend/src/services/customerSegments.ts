import { subMonths, format } from 'date-fns';

export interface SegmentFilters {
  city: string;
  min: string;
  max: string;
  purchase: string;
  days: string;
  from: string;
  to: string;
  sort: string;
}
export const emptySegment: SegmentFilters = {
  city: '',
  min: '',
  max: '',
  purchase: 'all',
  days: '30',
  from: '',
  to: '',
  sort: 'balance',
};
export const dayKey = (value: any): string => {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const d = value?.toDate?.() || new Date(value?.seconds ? value.seconds * 1000 : value);
  return Number.isNaN(d.getTime()) ? '' : format(d, 'yyyy-MM-dd');
};
export const activeBills = (bills: any[]) =>
  bills.filter((b) => !b.deleted_at && !b.returned_at && b.status !== 'cancelled');
export const lastPurchase = (a: any) =>
  activeBills(a.invoices || [])
    .map((b) => dayKey(b.issue_date || b.created_at))
    .filter(Boolean)
    .sort()
    .slice(-1)[0] || '';
export const overdueBalance = (a: any, now = new Date()) =>
  activeBills(a.credit?.invoices || a.invoices || [])
    .filter((b) => b.due_date && dayKey(b.due_date) < format(now, 'yyyy-MM-dd'))
    .reduce((n, b) => n + Math.max(0, Number(b.remaining_amount) || 0), 0);
export function segmentProblem(f: SegmentFilters) {
  if (
    (f.min !== '' && (!Number.isFinite(Number(f.min)) || Number(f.min) < 0)) ||
    (f.max !== '' && (!Number.isFinite(Number(f.max)) || Number(f.max) < 0))
  )
    return 'Enter a valid non-negative balance.';
  if (f.min !== '' && f.max !== '' && Number(f.min) > Number(f.max))
    return 'Minimum balance must not exceed maximum balance.';
  if (f.purchase === 'range' && (!f.from || !f.to || f.from > f.to)) return 'Choose a valid purchase date range.';
  if (f.purchase === 'days' && (!Number.isInteger(Number(f.days)) || Number(f.days) < 1))
    return 'Enter a whole number of days greater than zero.';
  return '';
}
export function matchesSegment(a: any, f: SegmentFilters, now = new Date()) {
  if (segmentProblem(f)) return false;
  if (
    f.city &&
    String(a.city || '')
      .trim()
      .toLowerCase() !== f.city.toLowerCase()
  )
    return false;
  if (
    (f.min !== '' && Number(a.balance || 0) < Number(f.min)) ||
    (f.max !== '' && Number(a.balance || 0) > Number(f.max))
  )
    return false;
  const last = lastPurchase(a);
  if (f.purchase === 'none') return !activeBills(a.invoices || []).length;
  if (f.purchase === 'month') return !!last && last < format(subMonths(now, 1), 'yyyy-MM-dd');
  if (f.purchase === 'days') {
    const cutoff = new Date(now);
    cutoff.setDate(cutoff.getDate() - Number(f.days));
    return !!last && last < format(cutoff, 'yyyy-MM-dd');
  }
  if (f.purchase === 'range')
    return activeBills(a.invoices || []).some((b) => {
      const date = dayKey(b.issue_date || b.created_at);
      return date >= f.from && date <= f.to;
    });
  return true;
}
export function sortAccounts(accounts: any[], sort: string) {
  return [...accounts].sort((a, b) =>
    sort === 'name'
      ? String(a.name).localeCompare(String(b.name))
      : sort === 'oldest'
        ? lastPurchase(a).localeCompare(lastPurchase(b))
        : sort === 'latest'
          ? lastPurchase(b).localeCompare(lastPurchase(a))
          : sort === 'overdue'
            ? overdueBalance(b) - overdueBalance(a)
            : Number(b.balance || 0) - Number(a.balance || 0),
  );
}
export function phoneKey(value: string) {
  const raw = String(value || '').replace(/[\s()-]/g, '');
  const phone = /^[6-9]\d{9}$/.test(raw) ? '+91' + raw : raw;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : '';
}
export function buildAudience(customers: any[], invoices: any[], accounts: any[]) {
  const byCustomer = new Map<string, any[]>();
  for (const bill of activeBills(invoices)) {
    if (!bill.customer_id) continue;
    const list = byCustomer.get(bill.customer_id) || [];
    list.push(bill);
    byCustomer.set(bill.customer_id, list);
  }
  const credit = new Map(accounts.map((a) => [a.id, a]));
  return customers.map((c) => ({
    ...c,
    invoices: byCustomer.get(c.id) || [],
    balance: Number(credit.get(c.id)?.balance || 0),
    credit: credit.get(c.id),
  }));
}
export function personalize(text: string, a: any) {
  return text.replace(
    /\{(name|balance|last_purchase|city)\}/g,
    (_, key) =>
      (
        ({
          name: a.name || 'Customer',
          balance: new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(a.balance || 0)),
          last_purchase: lastPurchase(a) || 'No purchase',
          city: a.city || '',
        }) as Record<string, string>
      )[key],
  );
}
