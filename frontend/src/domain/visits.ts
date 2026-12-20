import type { CustomerVisit } from '../data/shopData';
import { dayKey } from './installments';

// Mirrors backend/src/routes/visits.ts.
export const VISIT_PURPOSES = ['EMI collection', 'Khata collection', 'Delivery', 'Installation', 'Service / repair', 'Demo', 'Other'];
export const VISIT_OUTCOMES = ['Collected', 'Partly collected', 'Promised to pay', 'Not at home', 'Refused', 'Rescheduled', 'Done'];
export const COLLECTING = ['Collected', 'Partly collected'];

export type VisitWhen = 'overdue' | 'today' | 'upcoming' | 'closed';
/** Where a visit falls relative to today: a planned visit before today is overdue. */
export function visitWhen(v: CustomerVisit, now = new Date()): VisitWhen {
  if (v.status !== 'Planned') return 'closed';
  const today = dayKey(now);
  return v.planned_date < today ? 'overdue' : v.planned_date === today ? 'today' : 'upcoming';
}

/** Open promises to pay: the latest closed visit per customer that left a promise date. */
export function openPromises(visits: CustomerVisit[]) {
  const latest = new Map<string, CustomerVisit>();
  for (const v of visits) {
    if (v.status !== 'Done') continue;
    const prev = latest.get(v.customer_id);
    if (!prev || String(v.done_at) > String(prev.done_at)) latest.set(v.customer_id, v);
  }
  return [...latest.values()].filter((v) => v.promise_date).sort((a, b) => String(a.promise_date).localeCompare(String(b.promise_date)));
}
