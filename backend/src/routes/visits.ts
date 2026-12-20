import { Router } from 'express';
import { v4 as uuid } from 'uuid';
import { addDoc, getAllDocs, getDocById, updateDoc } from '../db/localdb.js';
import { actor, shortText, todayIST } from '../installmentHistory.js';

// Customer visits: a planned trip to a customer (collecting an EMI or khata
// balance, delivery, installation, service) and what happened. Payments are
// recorded through their own routes; a visit keeps the amount and the outcome,
// so the Collection Hub can show promises to pay and who visited when.

const router = Router();
export const VISIT_PURPOSES = ['EMI collection', 'Khata collection', 'Delivery', 'Installation', 'Service / repair', 'Demo', 'Other'];
export const VISIT_OUTCOMES = ['Collected', 'Partly collected', 'Promised to pay', 'Not at home', 'Refused', 'Rescheduled', 'Done'];
const validDate = (v: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && Number.isFinite(Date.parse(String(v) + 'T00:00:00Z'));
const amount = (v: unknown) => Math.round(Math.max(0, Number(v) || 0) * 100) / 100;
const entry = (req: any, action: string, note: string) => ({ id: uuid(), at: new Date().toISOString(), action, ...actor(req), note });

router.get('/', async (_req, res) => {
  const visits = await getAllDocs<any>('customer_visits');
  res.json(visits.sort((a, b) => String(b.planned_date).localeCompare(String(a.planned_date)) || String(b.created_at).localeCompare(String(a.created_at))));
});

async function plan(req: any, body: any) {
  const customer: any = await getDocById('customers', String(body.customer_id || ''));
  if (!customer) return { error: 'Choose a customer for the visit' };
  if (!validDate(body.planned_date)) return { error: 'Choose a valid visit date' };
  const purpose = VISIT_PURPOSES.includes(body.purpose) ? body.purpose : '';
  if (!purpose) return { error: 'Choose what the visit is for' };
  if (body.emi_id && !(await getDocById('emis', String(body.emi_id)))) return { error: 'Installment plan not found' };
  return {
    visit: {
      id: uuid(),
      customer_id: customer.id,
      customer_name: String(customer.name || ''),
      mobile: String(customer.mobile || ''),
      address: shortText(customer.address || customer.city, 300),
      emi_id: String(body.emi_id || ''),
      invoice_id: String(body.invoice_id || ''),
      purpose,
      planned_date: String(body.planned_date),
      assigned_to: shortText(body.assigned_to, 100),
      notes: shortText(body.notes, 500),
      status: 'Planned',
      created_by: actor(req).by,
      created_at: new Date().toISOString(),
      history: [entry(req, 'planned', `Visit planned for ${body.planned_date}: ${purpose}`)],
    },
  };
}

router.post('/', async (req, res) => {
  const result = await plan(req, req.body);
  if ('error' in result) return res.status(400).json({ error: result.error });
  await addDoc('customer_visits', result.visit);
  res.status(201).json(result.visit);
});

// action: done (outcome, amount_collected, mode, promise_date, promise_amount, next_visit_date, notes),
// cancel (reason), edit (planned_date, purpose, assigned_to, notes) or reopen.
router.put('/:id', async (req, res) => {
  const visit: any = await getDocById('customer_visits', String(req.params.id));
  if (!visit) return res.status(404).json({ error: 'Visit not found' });
  const b = req.body || {};
  const history = visit.history || [];
  let patch: any;
  let follow: any = null;
  if (b.action === 'done') {
    if (visit.status !== 'Planned') return res.status(409).json({ error: 'This visit is already closed. Reopen it to change the outcome.' });
    if (!VISIT_OUTCOMES.includes(b.outcome)) return res.status(400).json({ error: 'Choose what happened on the visit' });
    const collected = amount(b.amount_collected);
    if (['Collected', 'Partly collected'].includes(b.outcome) && collected <= 0) return res.status(400).json({ error: 'Enter the amount collected' });
    if (b.outcome === 'Promised to pay' && !validDate(b.promise_date)) return res.status(400).json({ error: 'Enter the date the customer promised to pay' });
    if (b.next_visit_date && !validDate(b.next_visit_date)) return res.status(400).json({ error: 'Choose a valid date for the next visit' });
    if (b.promise_date && b.promise_date < todayIST()) return res.status(400).json({ error: 'A promise date cannot be in the past' });
    patch = {
      status: 'Done',
      outcome: b.outcome,
      amount_collected: collected,
      mode: collected ? shortText(b.mode, 40) || 'Cash' : '',
      promise_date: b.outcome === 'Promised to pay' || b.outcome === 'Partly collected' ? String(b.promise_date || '') : '',
      promise_amount: amount(b.promise_amount),
      payment_ids: Array.isArray(b.payment_ids) ? b.payment_ids.map(String).slice(0, 60) : [],
      notes: b.notes !== undefined ? shortText(b.notes, 500) : visit.notes,
      done_at: new Date().toISOString(),
      done_by: actor(req).by,
    };
    const parts = [b.outcome, collected ? `collected ₹${collected}${patch.mode ? ' · ' + patch.mode : ''}` : '', patch.promise_date ? `promised ${patch.promise_date}` : ''].filter(Boolean);
    patch.history = [...history, entry(req, 'done', parts.join(' · '))].slice(-50);
    if (b.next_visit_date) {
      const next = await plan(req, { ...visit, planned_date: b.next_visit_date, notes: `Follow-up: ${b.outcome}` });
      if ('error' in next) return res.status(400).json({ error: next.error });
      follow = next.visit;
    }
  } else if (b.action === 'cancel') {
    if (visit.status !== 'Planned') return res.status(409).json({ error: 'Only a planned visit can be cancelled' });
    patch = { status: 'Cancelled', history: [...history, entry(req, 'cancelled', shortText(b.reason) || 'Cancelled')].slice(-50) };
  } else if (b.action === 'edit') {
    if (visit.status !== 'Planned') return res.status(409).json({ error: 'Only a planned visit can be changed' });
    if (b.planned_date !== undefined && !validDate(b.planned_date)) return res.status(400).json({ error: 'Choose a valid visit date' });
    if (b.purpose !== undefined && !VISIT_PURPOSES.includes(b.purpose)) return res.status(400).json({ error: 'Choose what the visit is for' });
    patch = {
      ...(b.planned_date !== undefined ? { planned_date: b.planned_date } : {}),
      ...(b.purpose !== undefined ? { purpose: b.purpose } : {}),
      ...(b.assigned_to !== undefined ? { assigned_to: shortText(b.assigned_to, 100) } : {}),
      ...(b.notes !== undefined ? { notes: shortText(b.notes, 500) } : {}),
    };
    patch.history = [...history, entry(req, 'edited', b.planned_date && b.planned_date !== visit.planned_date ? `Moved to ${b.planned_date}` : 'Details changed')].slice(-50);
  } else if (b.action === 'reopen') {
    if (visit.status === 'Planned') return res.status(409).json({ error: 'This visit is already open' });
    patch = { status: 'Planned', outcome: '', amount_collected: 0, mode: '', promise_date: '', promise_amount: 0, payment_ids: [], done_at: '', done_by: '', history: [...history, entry(req, 'reopened', shortText(b.reason) || 'Reopened')].slice(-50) };
  } else return res.status(400).json({ error: 'Choose done, cancel, edit or reopen' });
  patch.updated_at = new Date().toISOString();
  await updateDoc('customer_visits', visit.id, patch);
  if (follow) await addDoc('customer_visits', follow);
  res.json({ ...visit, ...patch, ...(follow ? { follow_up: follow } : {}) });
});

export default router;
