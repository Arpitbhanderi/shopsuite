import { supplierAccounts, supplierAccount } from './supplierAccounts.js';
import { Router } from 'express';
import { randomUUID as uuid } from 'crypto';
import { addDoc, updateDoc, getAllDocs, getDocById, getBatch, collections } from '../db/localdb.js';

const router = Router();
const key = (v: unknown) => String(v || '').trim().toLowerCase();
const text = (v: unknown) => String(v || '').trim();
const money = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(new Date(v).getTime()) && new Date(v).toISOString().slice(0, 10) === v;
const optionalDate = (v: unknown) => !v || date(v);
const modes = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Mandate'];
const reasons = ['Warranty', 'Stock fault', 'Damaged stock', 'Wrong item', 'Other'];
const days = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const active = (r: any) => !r.voided_at;
const stale = (r: any, b: any) => 'expected_version' in b && b.expected_version !== (r.edit_version || '') || 'expected_updated_at' in b && b.expected_updated_at !== (r.updated_at || r.created_at || '');
function corrected(existing: any, changes: any, req: any) {
  const at = new Date().toISOString();
  const fields = Object.keys(changes).filter(k => JSON.stringify(existing[k] ?? '') !== JSON.stringify(changes[k] ?? ''));
  return { ...changes, updated_at: at, edit_version: uuid(), edit_history: [...(existing.edit_history || []), { at, by: req.staff?.name || 'Shop user', reason: text(req.body.correction_reason) || 'Entry corrected', changes: fields.map(field => ({ field, before: existing[field] ?? '', after: changes[field] ?? '' })) }] };
}

// Names match existing purchase accounts, so older suppliers need no migration.
router.get('/', async (_req, res) => {
  const [profiles, purchases, payments, visits, tasks, returns] = await Promise.all(
    ['supplier_profiles', 'purchases', 'supplier_payments', 'supplier_visits', 'supplier_tasks', 'supplier_returns'].map(n => n === 'purchases' ? supplierAccounts() : getAllDocs<any>(n))
  );
  const names = new Map<string, string>();
  for (const p of [...purchases.map(p => ({ name: p.supplier })), ...profiles]) if (text(p.name)) names.set(key(p.name), text(p.name));
  res.json([...names].map(([supplier_key, name]) => {
    const profile = profiles.find(p => key(p.name) === supplier_key) || {};
    const bills = purchases.filter(p => key(p.supplier) === supplier_key).map(p => {
      const paid = money(payments.filter(r => active(r) && r.purchase_id === p.id).reduce((n, r) => n + Number(r.amount), 0));
      return { ...p, paid, balance: money(Number(p.total) - paid) };
    });
    const receipts = payments.filter(r => bills.some(b => b.id === r.purchase_id));
    return { ...profile, key: supplier_key, name, purchases: bills.sort((a, b) => b.date.localeCompare(a.date)),
      total: money(bills.reduce((n, p) => n + Number(p.total), 0)), paid: money(receipts.filter(active).reduce((n, p) => n + Number(p.amount), 0)),
      balance: money(bills.reduce((n, p) => n + p.balance, 0)), payments: receipts.sort((a, b) => b.date.localeCompare(a.date)),
      visits: visits.filter(v => v.supplier_key === supplier_key).sort((a, b) => b.date.localeCompare(a.date) || String(b.created_at).localeCompare(String(a.created_at))),
      tasks: tasks.filter(t => t.supplier_key === supplier_key).sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999')),
      returns: returns.filter(r => r.supplier_key === supplier_key).sort((a, b) => b.date.localeCompare(a.date)) };
  }).sort((a, b) => a.name.localeCompare(b.name)));
});

router.post('/profile', async (req, res) => {
  const b = req.body;
  if (!text(b.name) || text(b.name).length > 150 || !days.includes(b.visit_day || '') || !optionalDate(b.next_visit)) return res.status(400).json({ error: 'Enter supplier name, a valid visit day and next visit date' });
  const profiles = await getAllDocs<any>('supplier_profiles');
  const existing = b.id ? profiles.find(p => p.id === b.id) : profiles.find(p => key(p.name) === key(b.key || b.name));
  const originalKey = key(existing?.name || b.key || b.name);
  if (b.id && !existing) return res.status(404).json({ error: 'Supplier not found. Refresh and try again.' });
  if (existing && stale(existing, b)) return res.status(409).json({ error: 'Supplier details changed in another window. Refresh before editing again.' });
  if (existing && !b.key && !b.id) return res.status(409).json({ error: 'This supplier already exists. Open their details to edit the contact or notes.' });
  const purchases = await getAllDocs<any>('purchases');
  if (b.key && !existing && !purchases.some(p => key(p.supplier) === originalKey)) return res.status(404).json({ error: 'Supplier not found. Refresh before editing again.' });
  if (originalKey !== key(b.name) && (profiles.some(p => key(p.name) === key(b.name) && p.id !== existing?.id) || purchases.some(p => key(p.supplier) === key(b.name)))) return res.status(409).json({ error: 'Another supplier already uses that name. Choose a different name; accounts cannot be merged here.' });
  const fields = { name: text(b.name), contact: text(b.contact), mobile: text(b.mobile), address: text(b.address), gstin: text(b.gstin), visit_day: b.visit_day || '', next_visit: b.next_visit || '', notes: text(b.notes) };
  const record = { ...(existing || {}), id: existing?.id || uuid(), ...(existing ? corrected(existing, fields, req) : { ...fields, updated_at: new Date().toISOString() }) };
  const batch = getBatch();
  batch.set(collections.supplierProfiles().doc(record.id), record);
  if (originalKey !== key(b.name)) {
    // Correcting a company name keeps every existing account and note attached.
    for (const p of purchases.filter(p => key(p.supplier) === originalKey)) batch.update(collections.purchases().doc(p.id), { supplier: record.name });
    for (const p of (await getAllDocs<any>('supplier_payments')).filter(p => key(p.supplier) === originalKey || purchases.some(bill => bill.id === p.purchase_id && key(bill.supplier) === originalKey))) batch.update(collections.supplierPayments().doc(p.id), { supplier: record.name });
    for (const [name, ref] of [['supplier_visits', collections.supplierVisits], ['supplier_tasks', collections.supplierTasks], ['supplier_returns', collections.supplierReturns]] as const) {
      for (const row of (await getAllDocs<any>(name)).filter(r => r.supplier_key === originalKey)) batch.update(ref().doc(row.id), { supplier_key: key(record.name) });
    }
  }
  await batch.commit();
  res.status(201).json(record);
});

async function knownSupplier(name: unknown) {
  const [profiles, purchases] = await Promise.all([getAllDocs<any>('supplier_profiles'), getAllDocs<any>('purchases')]);
  return profiles.some(p => key(p.name) === key(name)) || purchases.some(p => key(p.supplier) === key(name));
}

router.post('/opening-balance', async (req, res) => {
  const b = req.body;
  if (!await knownSupplier(b.supplier)) return res.status(404).json({ error: 'Supplier not found' });
  const profiles = await getAllDocs<any>('supplier_profiles');
  const existing = profiles.find(p => key(p.name) === key(b.supplier));
  if (existing && stale(existing, b)) return res.status(409).json({ error: 'Supplier balance changed in another window. Refresh before editing again.' });
  if (!existing && (b.expected_version || b.expected_updated_at)) return res.status(409).json({ error: 'Supplier details changed. Refresh before editing again.' });
  const amount = money(Number(b.amount));
  if (b.amount === '' || b.amount == null || !Number.isFinite(amount) || Number(b.amount) < 0 || !date(b.date)) return res.status(400).json({ error: 'Enter a non-negative old pending amount and valid balance date' });
  const paid = existing ? money((await getAllDocs<any>('supplier_payments')).filter(p => active(p) && p.purchase_id === `opening:${existing.id}`).reduce((n, p) => n + Number(p.amount), 0)) : 0;
  if (amount < paid) return res.status(400).json({ error: 'Old pending amount cannot be less than payments already recorded against it. Correct those payments first.' });
  if (existing?.opening_date && !text(b.correction_reason)) return res.status(400).json({ error: 'Enter a reason for correcting the old pending balance' });
  const fields = { opening_amount: amount, opening_date: b.date, opening_notes: text(b.notes) };
  const record = { ...(existing || { id: uuid(), name: text(b.supplier) }), ...(existing ? corrected(existing, fields, req) : { ...fields, updated_at: new Date().toISOString() }) };
  await addDoc('supplier_profiles', record);
  res.status(201).json(record);
});

router.post('/visits', async (req, res) => {
  const b = req.body;
  if (!text(b.supplier) || !date(b.date) || !text(b.visitor) || !optionalDate(b.next_visit)) return res.status(400).json({ error: 'Choose supplier, visit date and the name of the person who came' });
  if (!await knownSupplier(b.supplier)) return res.status(404).json({ error: 'Supplier not found' });
  const amount = money(Number(b.amount || 0));
  if (!Number.isFinite(Number(b.amount || 0)) || Number(b.amount || 0) < 0) return res.status(400).json({ error: 'Payment amount cannot be negative' });
  let purchase: any = null;
  if (amount > 0) {
    purchase = await supplierAccount(String(b.purchase_id));
    if (!purchase || key(purchase.supplier) !== key(b.supplier)) return res.status(400).json({ error: 'Select a bill belonging to this supplier for the payment' });
    const paid = (await getAllDocs<any>('supplier_payments')).filter(p => active(p) && p.purchase_id === purchase.id).reduce((n, p) => n + Number(p.amount), 0);
    if (amount > money(Number(purchase.total) - paid) || !modes.includes(b.mode)) return res.status(400).json({ error: 'Payment must not exceed this bill balance; choose a payment mode' });
  }
  const record = { id: uuid(), supplier_key: key(b.supplier), date: b.date, visitor: text(b.visitor), brought: text(b.brought), handed_over: text(b.handed_over), reference: text(b.reference), notes: text(b.notes), next_visit: b.next_visit || '', created_at: new Date() };
  const batch = getBatch();
  batch.set(collections.supplierVisits().doc(record.id), record);
  if (amount > 0) {
    const receipt = { id: uuid(), purchase_id: purchase.id, supplier: purchase.supplier, visit_id: record.id, amount, mode: b.mode, date: b.date, reference: text(b.payment_reference), created_at: new Date() };
    batch.set(collections.supplierPayments().doc(receipt.id), receipt);
  }
  // A new appointment and visit/payment are saved together.
  const profiles = await getAllDocs<any>('supplier_profiles');
  const profile = profiles.find(p => key(p.name) === key(b.supplier));
  if (b.next_visit) {
    const id = profile?.id || uuid();
    batch.set(collections.supplierProfiles().doc(id), { ...(profile || { id, name: text(b.supplier) }), next_visit: b.next_visit, updated_at: new Date() });
  } else if (profile?.next_visit && profile.next_visit <= b.date) {
    batch.update(collections.supplierProfiles().doc(profile.id), { next_visit: '', updated_at: new Date() });
  }
  await batch.commit();
  res.status(201).json(record);
});

router.put('/visits/:id', async (req, res) => {
  const b = req.body, existing = await getDocById<any>('supplier_visits', req.params.id);
  if (!existing) return res.status(404).json({ error: 'Visit not found' });
  if (!active(existing) || stale(existing, b)) return res.status(409).json({ error: 'This visit was removed or changed. Refresh before editing again.' });
  if (!text(b.visitor) || !date(b.date) || !optionalDate(b.next_visit)) return res.status(400).json({ error: 'Enter the visitor name and valid visit dates' });
  if (!await knownSupplier(b.supplier)) return res.status(404).json({ error: 'Supplier not found' });
  if (key(b.supplier) !== existing.supplier_key && (await getAllDocs<any>('supplier_payments')).some(p => active(p) && p.visit_id === existing.id)) return res.status(409).json({ error: 'Correct or remove this visit’s linked payment first before moving the visit to another supplier.' });
  const changes = { supplier_key: key(b.supplier), visitor: text(b.visitor), date: b.date, brought: text(b.brought), handed_over: text(b.handed_over), reference: text(b.reference), notes: text(b.notes), next_visit: b.next_visit || '' };
  const update = corrected(existing, changes, req), batch = getBatch();
  batch.update(collections.supplierVisits().doc(existing.id), update);
  // Only update the live appointment if it still belongs to this visit. Editing
  // an old note must not overwrite a newer appointment made elsewhere.
  if (changes.next_visit !== existing.next_visit || changes.supplier_key !== existing.supplier_key) {
    const profiles = await getAllDocs<any>('supplier_profiles');
    const oldProfile = profiles.find(p => key(p.name) === existing.supplier_key);
    const target = profiles.find(p => key(p.name) === changes.supplier_key);
    if (oldProfile?.next_visit && oldProfile.next_visit === existing.next_visit && (!target || target.id !== oldProfile.id)) batch.update(collections.supplierProfiles().doc(oldProfile.id), { next_visit: '', updated_at: new Date().toISOString() });
    if (!target || !target.next_visit || target.next_visit === existing.next_visit) {
      const id = target?.id || uuid();
      batch.set(collections.supplierProfiles().doc(id), { ...(target || { id, name: text(b.supplier) }), next_visit: changes.next_visit, updated_at: new Date().toISOString() });
    }
  }
  await batch.commit();
  res.json({ ...existing, ...update });
});

router.put('/payments/:id', async (req, res) => {
  const b = req.body, existing = await getDocById<any>('supplier_payments', req.params.id);
  if (!existing) return res.status(404).json({ error: 'Payment not found' });
  if (!active(existing) || stale(existing, b)) return res.status(409).json({ error: 'This payment was removed or changed. Refresh before editing again.' });
  const purchase = await supplierAccount(String(b.purchase_id));
  if (!purchase || key(purchase.supplier) !== key(b.supplier)) return res.status(400).json({ error: 'Choose a bill belonging to the selected supplier' });
  const amount = money(Number(b.amount));
  const paid = (await getAllDocs<any>('supplier_payments')).filter(p => active(p) && p.id !== existing.id && p.purchase_id === purchase.id).reduce((n, p) => n + Number(p.amount), 0);
  if (!Number.isFinite(amount) || amount <= 0 || amount > money(Number(purchase.total) - paid) || !modes.includes(b.mode) || !date(b.date) || !text(b.correction_reason)) return res.status(400).json({ error: 'Enter a positive amount within the bill balance, valid payment mode/date and reason for correction' });
  const visit = existing.visit_id ? await getDocById<any>('supplier_visits', existing.visit_id) : null;
  const update = corrected(existing, { purchase_id: purchase.id, supplier: purchase.supplier, amount, mode: b.mode, date: b.date, reference: text(b.reference), visit_id: visit && visit.supplier_key === key(purchase.supplier) ? visit.id : '' }, req);
  await updateDoc('supplier_payments', existing.id, update);
  res.json({ ...existing, ...update });
});

router.post('/tasks', async (req, res) => {
  const b = req.body;
  if (!text(b.supplier) || !text(b.description) || !['Order', 'Follow up', 'Note'].includes(b.type) || !['Normal', 'Urgent'].includes(b.priority) || !optionalDate(b.due_date)) return res.status(400).json({ error: 'Enter an item or note, type, priority and valid reminder date' });
  if (!await knownSupplier(b.supplier)) return res.status(404).json({ error: 'Supplier not found' });
  const existing = b.id ? await getDocById<any>('supplier_tasks', String(b.id)) : null;
  if (b.id && !existing) return res.status(404).json({ error: 'Note not found' });
  if (existing && (!active(existing) || stale(existing, b))) return res.status(409).json({ error: 'This note was removed or changed. Refresh before editing again.' });
  const fields = { supplier_key: key(b.supplier), description: text(b.description), quantity: text(b.quantity), type: b.type, priority: b.priority, due_date: b.due_date || '', notes: text(b.notes) };
  const record = { ...(existing || {}), id: existing?.id || uuid(), status: existing?.status || 'Open', created_at: existing?.created_at || new Date(), ...(existing ? corrected(existing, fields, req) : { ...fields, updated_at: new Date().toISOString() }) };
  await addDoc('supplier_tasks', record);
  res.status(201).json(record);
});
router.put('/tasks/:id', async (req, res) => {
  const existing = await getDocById<any>('supplier_tasks', req.params.id);
  if (!existing) return res.status(404).json({ error: 'Note not found' });
  if (!active(existing) || stale(existing, req.body)) return res.status(409).json({ error: 'This note was removed or changed. Refresh before editing again.' });
  if (!['Open', 'Done'].includes(req.body.status)) return res.status(400).json({ error: 'Choose Open or Done' });
  const update = corrected(existing, { status: req.body.status, completed_at: req.body.status === 'Done' ? new Date().toISOString() : '' }, req);
  await updateDoc('supplier_tasks', existing.id, update);
  res.json({ ...existing, ...update });
});

router.post('/returns', async (req, res) => {
  const b = req.body;
  if (!text(b.supplier) || !text(b.item) || !Number.isFinite(Number(b.quantity)) || Number(b.quantity) <= 0 || !date(b.date) || !reasons.includes(b.reason) || !optionalDate(b.expected_date)) return res.status(400).json({ error: 'Enter item, positive quantity, handover date, reason and valid expected date' });
  if (!await knownSupplier(b.supplier)) return res.status(404).json({ error: 'Supplier not found' });
  const record = { id: uuid(), supplier_key: key(b.supplier), item: text(b.item), quantity: Number(b.quantity), unit: text(b.unit) || 'pcs', date: b.date, reason: b.reason, expected_date: b.expected_date || '', reference: text(b.reference), serial: text(b.serial), customer: text(b.customer), handed_to: text(b.handed_to), notes: text(b.notes), received_quantity: 0, status: 'Pending', resolution: '', resolved_date: '', created_at: new Date() };
  await addDoc('supplier_returns', record);
  res.status(201).json(record);
});
router.put('/returns/:id', async (req, res) => {
  const existing = await getDocById<any>('supplier_returns', req.params.id);
  if (!existing) return res.status(404).json({ error: 'Return record not found' });
  if (!active(existing) || stale(existing, req.body)) return res.status(409).json({ error: 'This handover was removed or changed. Refresh before editing again.' });
  const b = req.body, received = Number(b.received_quantity);
  const details: any = {};
  if (b.kind === 'return') {
    if (!text(b.item) || !Number.isFinite(Number(b.quantity)) || Number(b.quantity) <= 0 || !date(b.date) || !reasons.includes(b.reason)) return res.status(400).json({ error: 'Enter item, positive quantity, valid handover date and reason' });
    if (!await knownSupplier(b.supplier)) return res.status(404).json({ error: 'Supplier not found' });
    Object.assign(details, { supplier_key: key(b.supplier), item: text(b.item), quantity: Number(b.quantity), unit: text(b.unit) || 'pcs', date: b.date, reason: b.reason, reference: text(b.reference), serial: text(b.serial), customer: text(b.customer), handed_to: text(b.handed_to), notes: text(b.notes) });
  }
  const quantity = details.quantity ?? existing.quantity;
  if (!['Pending', 'Part received', 'Replaced', 'Credit received', 'Closed without replacement'].includes(b.status) || !Number.isFinite(received) || received < 0 || received > quantity || !optionalDate(b.expected_date) || !optionalDate(b.resolved_date)) return res.status(400).json({ error: 'Choose valid status, received quantity and dates' });
  const closed = ['Replaced', 'Credit received', 'Closed without replacement'].includes(b.status);
  if (closed && (!date(b.resolved_date) || !text(b.resolution))) return res.status(400).json({ error: 'Enter the resolution date and what you received or agreed' });
  if (b.status === 'Replaced' && received !== quantity || b.status === 'Part received' && !(received > 0 && received < quantity) || b.status === 'Pending' && received !== 0) return res.status(400).json({ error: 'Received quantity must match the chosen status' });
  const update = corrected(existing, { ...details, status: b.status, received_quantity: received, expected_date: b.expected_date || '', resolved_date: closed ? b.resolved_date : '', resolution: text(b.resolution) }, req);
  await updateDoc('supplier_returns', existing.id, update);
  res.json({ ...existing, ...update });
});

router.put('/:entity/:id/void', async (req, res) => {
  const names: Record<string, string> = { visits: 'supplier_visits', tasks: 'supplier_tasks', returns: 'supplier_returns', payments: 'supplier_payments' };
  const name = names[req.params.entity], b = req.body;
  if (!name) return res.status(404).json({ error: 'Unsupported entry type' });
  const existing = await getDocById<any>(name, req.params.id);
  if (!existing) return res.status(404).json({ error: 'Entry not found' });
  if (typeof b.void !== 'boolean' || !text(b.correction_reason)) return res.status(400).json({ error: 'Enter a reason for removing or restoring this entry' });
  if (stale(existing, b)) return res.status(409).json({ error: 'This entry changed in another window. Refresh before trying again.' });
  if (Boolean(existing.voided_at) === b.void) return res.json(existing);
  if (!b.void && name === 'supplier_payments') {
    const purchase = await supplierAccount(existing.purchase_id);
    const paid = (await getAllDocs<any>(name)).filter(p => active(p) && p.id !== existing.id && p.purchase_id === existing.purchase_id).reduce((n, p) => n + Number(p.amount), 0);
    if (!purchase || Number(existing.amount) > money(Number(purchase.total) - paid)) return res.status(409).json({ error: 'Restoring this payment would overpay the bill. Correct the other payments first.' });
  }
  const extra: any = {};
  if (!b.void && name === 'supplier_payments' && existing.visit_id) {
    const visit = await getDocById<any>('supplier_visits', existing.visit_id);
    if (!visit || visit.supplier_key !== key(existing.supplier)) extra.visit_id = '';
  }
  const update = corrected(existing, { ...extra, voided_at: b.void ? new Date().toISOString() : '', void_reason: b.void ? text(b.correction_reason) : '' }, req);
  await updateDoc(name, existing.id, update);
  res.json({ ...existing, ...update });
});

export default router;
