import { Router, Request, Response } from 'express';
import { collections, addDoc, updateDoc, getDocById, getBatch } from '../db/localdb.js';
import { v4 as uuidv4 } from 'uuid';
import { receiptSnapshot, renderReceipt } from '../paymentReceipt.js';
import { defaultBusiness } from './shop.js';
import { actor, historyEntry, receivedDate, shortText, todayIST } from '../installmentHistory.js';

const router = Router();

interface Payment {
  id: string;
  emi_id: string;
  invoice_id?: string;
  payment_number: number;
  amount: number;
  payment_date: string | Date;
  status: 'Done' | 'Remaining';
  mode?: string;
  reference_id?: string;
  created_at: Date;
  updated_at: Date;
  received_at?: string | null;
  received_by?: string;
  received_by_id?: string;
  recorded_at?: string;
  notes?: string;
  history?: any[];
  receipt?: ReturnType<typeof receiptSnapshot>;
  late_fee?: number;
  late_fee_status?: 'due' | 'paid' | 'waived' | '';
  late_fee_note?: string;
  late_fee_paid_at?: string;
  late_fee_mode?: string;
  late_fee_reference?: string;
  late_fee_received_by?: string;
  late_fee_waived_by?: string;
  late_fee_autopay?: { addon_id: string; subscription_id: string; added_at: string; by: string } | null;
}

const rupees = (n: number) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });

async function snapshot(payment: Payment) {
  const plan: any = await getDocById('emis', payment.emi_id);
  if (!plan) return null;
  const customer = await getDocById('customers', plan.customer_id);
  const siblings = await collections.payments().where('emi_id', '==', payment.emi_id).get();
  const business = {...defaultBusiness, ...await getDocById<any>('shop_settings', 'business')};
  return receiptSnapshot(payment, plan, customer, siblings.docs.map(doc => ({...doc.data(), id:doc.id})), business);
}

router.get('/:id/print', async (req, res) => {
  try {
    const payment = await getDocById<Payment>('payments', String(req.params.id));
    if (!payment) return res.status(404).json({error:'Payment not found'});
    if (payment.status !== 'Done') return res.status(409).json({error:'A receipt is available only for a paid installment'});
    const receipt = payment.receipt || await snapshot(payment);
    if (!receipt) return res.status(404).json({error:'Installment plan not found'});
    res.setHeader('Cache-Control','no-store');
    res.type('html').send(renderReceipt(receipt, String(req.query.paper || 'A5'), !payment.receipt));
  } catch (error) {
    console.error('Error preparing receipt:',error);
    res.status(500).json({error:'Could not prepare payment receipt'});
  }
});

// Get all payments
router.get('/', async (_req: Request, res: Response) => {
  try {
    const snapshot = await collections.payments().orderBy('created_at', 'desc').get();
    const payments = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));
    res.json(payments);
  } catch (error) {
    console.error('Error fetching payments:', error);
    res.status(500).json({ error: 'Failed to fetch payments' });
  }
});

// Get payments by EMI
router.get('/emi/:emiId', async (req: Request, res: Response) => {
  try {
    const { emiId } = req.params;
    const snapshot = await collections.payments()
      .where('emi_id', '==', emiId)
      .orderBy('payment_number', 'asc')
      .get();
    const payments = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));
    res.json(payments);
  } catch (error) {
    console.error('Error fetching EMI payments:', error);
    res.status(500).json({ error: 'Failed to fetch payments' });
  }
});

// Create payment
router.post('/', async (req: Request, res: Response) => {
  try {
    const { emi_id, payment_number, amount, payment_date, status, mode, reference_id } = req.body;
    const plan:any=await getDocById('emis',String(emi_id || ''));if(plan?.invoice_id)return res.status(409).json({error:'This invoice already has a fixed installment schedule. Use its existing payments'});

    const id = uuidv4();
    const payment: Payment = {
      id,
      emi_id,
      payment_number,
      amount,
      payment_date: payment_date || new Date(),
      status: status || 'Remaining',
      mode: mode || '',
      reference_id: reference_id || '',
      created_at: new Date(),
      updated_at: new Date(),
      received_at: status === 'Done' ? todayIST() : null,
    };
    if (payment.status === 'Done') Object.assign(payment, { received_by: actor(req).by, received_by_id: actor(req).by_id, recorded_at: new Date().toISOString(), history: [historyEntry(req, 'paid', { amount: Number(amount), mode: mode || '', reference: reference_id || '', received_at: payment.received_at })] });

    if (payment.status === 'Done') {
      const receipt = await snapshot(payment);
      if (receipt) payment.receipt = receipt;
    }
    await addDoc<Payment>('payments', payment);
    res.status(201).json(payment);
  } catch (error) {
    console.error('Error creating payment:', error);
    res.status(500).json({ error: 'Failed to create payment' });
  }
});

// Late fee on one installment. It is kept apart from the installment amount and
// the invoice: set (add or change), paid, unpaid, waive or remove. Undoing,
// waiving and removing need the owner or a manager. A fee waiting on the next
// Razorpay AutoPay charge must be taken off AutoPay first (done by the server).
router.put('/:id/late-fee', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const existing = await getDocById<Payment>('payments', id);
    if (!existing) return res.status(404).json({ error: 'Payment not found' });
    const action = String(req.body.action || '');
    const who = actor(req);
    const manager = !who.role || ['owner', 'manager'].includes(who.role);
    const fee = Number(existing.late_fee) || 0, status = existing.late_fee_status || '';
    const onAutopay = !!existing.late_fee_autopay?.addon_id && status === 'due';
    const cleared = { late_fee_paid_at: '', late_fee_mode: '', late_fee_reference: '', late_fee_received_by: '', late_fee_waived_by: '' };
    let patch: Partial<Payment> = {}, note = '', extra: Record<string, any> = {};
    if (['unpaid', 'waive', 'remove'].includes(action) && !manager) return res.status(403).json({ error: 'Only the owner or a manager can undo, waive or remove a late fee.' });
    if (onAutopay && action !== 'paid') return res.status(409).json({ error: 'This late fee is on the next AutoPay charge. Take it off AutoPay first.' });
    if (action === 'set') {
      const amount = Number(Number(req.body.amount).toFixed(2));
      if (!Number.isFinite(amount) || amount < 1 || amount > 100000) return res.status(400).json({ error: 'Enter a late fee between ₹1 and ₹1,00,000.' });
      if (status === 'paid') return res.status(409).json({ error: 'This late fee is already received. Undo it before changing it.' });
      patch = { late_fee: amount, late_fee_status: 'due', late_fee_note: shortText(req.body.note), late_fee_autopay: null, ...cleared };
      note = status === 'due' && fee !== amount ? `Late fee changed from ${rupees(fee)} to ${rupees(amount)}` : `Late fee ${rupees(amount)} added`;
      extra = { amount };
      if (patch.late_fee_note) note += ` · ${patch.late_fee_note}`;
    } else if (action === 'paid') {
      if (status !== 'due') return res.status(409).json({ error: 'There is no late fee due on this installment.' });
      const day = receivedDate(req.body.received_at);
      if (day === null) return res.status(400).json({ error: 'Choose a valid received date that is not in the future' });
      const mode = shortText(req.body.mode, 40) || 'Cash', reference = shortText(req.body.reference_id, 100);
      patch = { late_fee_status: 'paid', late_fee_paid_at: day || todayIST(), late_fee_mode: mode, late_fee_reference: reference, late_fee_received_by: who.by };
      note = `Late fee ${rupees(fee)} received`;
      extra = { amount: fee, mode, reference, received_at: patch.late_fee_paid_at };
    } else if (action === 'unpaid') {
      if (status !== 'paid') return res.status(409).json({ error: 'This late fee is not marked received.' });
      if (/^pay_/.test(existing.late_fee_reference || '')) return res.status(409).json({ error: 'This late fee was paid through Razorpay. Refund it in Razorpay instead.' });
      patch = { late_fee_status: 'due', ...cleared };
      note = `Late fee ${rupees(fee)} receipt undone${req.body.reason ? ' · ' + shortText(req.body.reason) : ''}`;
      extra = { amount: fee };
    } else if (action === 'waive') {
      if (status !== 'due') return res.status(409).json({ error: 'There is no late fee due on this installment.' });
      patch = { late_fee_status: 'waived', late_fee_waived_by: who.by };
      note = `Late fee ${rupees(fee)} waived${req.body.reason ? ' · ' + shortText(req.body.reason) : ''}`;
      extra = { amount: fee };
    } else if (action === 'remove') {
      if (!status || status === 'paid') return res.status(409).json({ error: status ? 'A received late fee cannot be removed. Undo it first.' : 'There is no late fee on this installment.' });
      patch = { late_fee: 0, late_fee_status: '', late_fee_note: '', late_fee_autopay: null, ...cleared };
      note = `Late fee ${rupees(fee)} removed${req.body.reason ? ' · ' + shortText(req.body.reason) : ''}`;
    } else return res.status(400).json({ error: 'Choose set, paid, unpaid, waive or remove for a late fee' });
    const updateData: Partial<Payment> = { ...patch, updated_at: new Date(), history: [...(existing.history || []), historyEntry(req, 'late_fee', { ...extra, note })].slice(-100) };
    await updateDoc('payments', id, updateData);
    res.json({ ...existing, ...updateData });
  } catch (error) {
    console.error('Error updating late fee:', error);
    res.status(500).json({ error: 'Failed to update late fee' });
  }
});

// Update payment status
router.put('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { status, payment_date, mode, reference_id } = req.body;

    const existing = await getDocById<Payment>('payments', id);
    if (!existing) {
      return res.status(404).json({ error: 'Payment not found' });
    }
    if (!['Done','Remaining'].includes(status)) return res.status(400).json({error:'Choose Done or Remaining for an installment'});
    const chosenDate = receivedDate(req.body.received_at);
    if (chosenDate === null) return res.status(400).json({error:'Choose a valid received date that is not in the future'});

    const wasDone = existing.status === 'Done', nowDone = status === 'Done';
    const updateData: Partial<Payment> = {
      status,
      payment_date: payment_date || existing.payment_date || new Date(),
      updated_at: new Date(),
      received_at: nowDone ? chosenDate || existing.received_at || todayIST() : null,
    };
    if (mode !== undefined) updateData.mode = mode;
    if (reference_id !== undefined) updateData.reference_id = shortText(reference_id, 100);
    if (req.body.notes !== undefined) updateData.notes = shortText(req.body.notes);
    // Who received this installment. Kept until the payment is undone; the history keeps every change.
    if (nowDone && !wasDone) Object.assign(updateData, { received_by: actor(req).by, received_by_id: actor(req).by_id, recorded_at: new Date().toISOString() });
    if (!nowDone) Object.assign(updateData, { received_by: '', received_by_id: '', recorded_at: '', notes: '' });
    const merged0 = { ...existing, ...updateData };
    const action = nowDone && !wasDone ? 'paid' : !nowDone && wasDone ? 'undone' : nowDone && ['received_at','mode','reference_id','notes'].some((key) => String((existing as any)[key] ?? '') !== String((merged0 as any)[key] ?? '')) ? 'edited' : '';
    if (action) updateData.history = [...(existing.history || []), historyEntry(req, action, {
      amount: Number(existing.amount), mode: merged0.mode || '', reference: merged0.reference_id || '', received_at: wasDone && !nowDone ? existing.received_at || '' : merged0.received_at || '',
      note: action === 'undone' ? shortText(req.body.reason) : merged0.notes || '',
      ...(action === 'edited' ? { before: { received_at: existing.received_at || '', mode: existing.mode || '', reference: existing.reference_id || '' } } : {}),
    })].slice(-100);
    if (nowDone && (!wasDone || !existing.receipt)) {
      const receipt = await snapshot({...existing,...updateData});
      if (receipt) updateData.receipt = receipt;
    } else if (nowDone && existing.receipt) {
      updateData.receipt = {...existing.receipt, mode: merged0.mode || existing.receipt.mode, reference: merged0.reference_id ?? existing.receipt.reference, received: merged0.received_at || existing.receipt.received};
    }

    if(existing.invoice_id){
      updateData.payment_date = existing.payment_date;
      if(!['Done','Remaining'].includes(status))return res.status(400).json({error:'Choose Done or Remaining for an installment'});
      const invoice:any=await getDocById('invoices',existing.invoice_id);
      if(!invoice||invoice.deleted_at||invoice.returned_at)return res.status(409).json({error:'The linked invoice is no longer active'});
      const delta=(status==='Done'?Number(existing.amount):0)-(existing.status==='Done'?Number(existing.amount):0);
      const paid=Number((Number(invoice.paid_amount)+delta).toFixed(2));
      if(paid<0||paid>Number(invoice.total))return res.status(409).json({error:'This payment would exceed the linked invoice balance'});
      const batch=getBatch();
      const merged={...existing,...updateData};
      batch.update(collections.payments().doc(id),updateData);
      batch.update(collections.invoices().doc(invoice.id),{paid_amount:paid,remaining_amount:Number((invoice.total-paid).toFixed(2)),payment_status:paid===invoice.total?'paid':paid>0?'partial':'pending',updated_at:new Date()});
      const receiptId='installment-'+id;
      if(status==='Done')batch.set(collections.invoicePayments().doc(receiptId),{id:receiptId,invoice_id:invoice.id,customer_id:invoice.customer_id,source_payment_id:id,amount:Number(existing.amount),mode:merged.mode || 'Cash',payment_date:merged.received_at,notes:`Installment ${existing.payment_number}`,created_at:new Date()});else batch.delete(collections.invoicePayments().doc(receiptId));
      const plan:any=await getDocById('emis',existing.emi_id);
      const siblings=await collections.payments().where('emi_id','==',existing.emi_id).get();
      const completed=siblings.docs.every(doc=>doc.id===id?status==='Done':doc.data()?.status==='Done');
      if(plan&&plan.subscription_status!=='Defaulted')batch.update(collections.emis().doc(plan.id),{subscription_status:completed?'Completed':'Ongoing',updated_at:new Date()});
      await batch.commit();res.json(merged);return;
    }
    await updateDoc('payments', id, updateData);
    res.json({ ...existing, ...updateData });
  } catch (error) {
    console.error('Error updating payment:', error);
    res.status(500).json({ error: 'Failed to update payment' });
  }
});

export default router;
