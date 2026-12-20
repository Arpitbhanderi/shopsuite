import { installmentDueDate } from '../installments.js';
import { Router, Request, Response } from 'express';
import { collections, getDocById, getBatch, toJsDate } from '../db/localdb.js';
import { v4 as uuidv4 } from 'uuid';
import { actor, historyEntry, shortText, collectionMethod, autopayLive } from '../installmentHistory.js';

const router = Router();

interface EMI {
  id: string;
  customer_id: string;
  product_id?: string;
  invoice_id?: string;
  product_name: string;
  customer_name: string;
  city?: string;
  product_price: number;
  file_charge: number;
  total: number;
  down_payment: number;
  amount: number;
  emi_amount: number;
  total_emis: number;
  emi_date?: number;
  emi_start_date: string;
  subscription_id?: string;
  plan_id?: string;
  subscription_status: 'Ongoing' | 'Completed' | 'Defaulted';
  notes?: string;
  created_by?: string;
  history?: any[];
  created_at: Date;
  updated_at: Date;
}

// Fields a client is allowed to set/update
const EDITABLE_FIELDS = [
  'customer_id', 'customer_name', 'city', 'product_name', 'product_price', 'file_charge',
  'down_payment', 'amount', 'emi_amount', 'total_emis', 'emi_date',
  'emi_start_date', 'subscription_status', 'notes', 'collection_method',
] as const;
// subscription_id and plan_id are set only by the Razorpay AutoPay server, so a form cannot break the link.
// Fields that may change on a plan made from an invoice; its amounts and schedule follow the invoice.
const INVOICE_PLAN_FIELDS = ['subscription_status', 'notes', 'collection_method'];

// Field names shown in a plan's history.
const FIELD_LABELS: Record<string, string> = {
  city: 'City', product_name: 'Product', product_price: 'Product price', file_charge: 'File charge', down_payment: 'Down payment',
  amount: 'Financed amount', emi_amount: 'Installment amount', total_emis: 'Number of installments', emi_date: 'Payment day',
  emi_start_date: 'Start date', subscription_id: 'Subscription ID', plan_id: 'Plan ID', subscription_status: 'Status', notes: 'Notes', collection_method: 'How customer pays',
};

function pickEditable(body: any) {
  const data: any = {};
  for (const field of EDITABLE_FIELDS) {
    if (body[field] !== undefined) data[field] = body[field];
  }
  if (data.city !== undefined) data.city = String(data.city || '').trim();
  if (data.notes !== undefined) data.notes = shortText(data.notes, 500);
  if (data.collection_method !== undefined) data.collection_method = collectionMethod(data.collection_method);
  if (data.product_price !== undefined || data.file_charge !== undefined) {
    data.total = Number(body.product_price || 0) + Number(body.file_charge || 0);
  }
  return data;
}

async function customerLocation(emi: any) {
  const customer = emi.customer_id ? await getDocById<any>('customers', emi.customer_id) : null;
  return { ...emi, city: customer?.city || customer?.address || emi.city || '', customer_address: customer?.address || '', customer_pin_code: customer?.pin_code || '' };
}

// Get all EMIs
router.get('/', async (_req: Request, res: Response) => {
  try {
    const snapshot = await collections.emis().orderBy('created_at', 'desc').get();
    const emis = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    res.json(await Promise.all(emis.map(customerLocation)));
  } catch (error) {
    console.error('Error fetching EMIs:', error);
    res.status(500).json({ error: 'Failed to fetch EMIs' });
  }
});

// Get EMIs by customer
router.get('/customer/:customerId', async (req: Request, res: Response) => {
  try {
    const snapshot = await collections.emis()
      .where('customer_id', '==', String(req.params.customerId))
      .get();
    res.json(await Promise.all(snapshot.docs.map((doc) => customerLocation({ id: doc.id, ...doc.data() }))));
  } catch (error) {
    console.error('Error fetching customer EMIs:', error);
    res.status(500).json({ error: 'Failed to fetch customer EMIs' });
  }
});

// Get EMI by ID (with its payments)
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const emi = await getDocById<EMI>('emis', String(req.params.id));
    if (!emi) return res.status(404).json({ error: 'EMI not found' });

    const paymentsSnap = await collections.payments()
      .where('emi_id', '==', String(req.params.id))
      .get();
    const payments = paymentsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() } as any))
      .sort((a, b) => a.payment_number - b.payment_number);

    res.json({ ...await customerLocation(emi), payments });
  } catch (error) {
    console.error('Error fetching EMI:', error);
    res.status(500).json({ error: 'Failed to fetch EMI' });
  }
});

// Create EMI (also creates its payment installment records)
router.post('/', async (req: Request, res: Response) => {
  try {
    const data = pickEditable(req.body);
    if (!data.customer_id || !data.product_name || !data.emi_amount || !data.total_emis) {
      return res.status(400).json({ error: 'customer_id, product_name, emi_amount and total_emis are required' });
    }

    const start=String(data.emi_start_date || new Date().toISOString().slice(0,10));
    const startDate=new Date(start+'T00:00:00Z');
    const day=Number(data.emi_date ?? startDate.getUTCDate());
    if(!Number.isInteger(Number(data.total_emis)) || Number(data.total_emis)<1 || Number(data.total_emis)>120 || !Number.isInteger(day) || day<1 || day>31 || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(startDate.getTime()) || startDate.toISOString().slice(0,10)!==start)return res.status(400).json({error:'Choose 1-120 installments, a payment day from 1-31 and a valid start date'});
    data.emi_start_date=start;data.emi_date=day;data.subscription_status='Ongoing';

    // Resolve customer name from customer record if not supplied
    if (!data.customer_name) {
      const customer = await getDocById<any>('customers', data.customer_id);
      data.customer_name = customer?.name || '';
    }

    const location = await customerLocation(data); data.city = location.city;
    const id = uuidv4();
    const emi = {
      id,
      product_id: '',
      file_charge: 0,
      down_payment: 0,
      subscription_id: '',
      plan_id: '',
      subscription_status: 'Ongoing',
      total: Number(data.product_price || 0) + Number(data.file_charge || 0),
      ...data,
      created_by: actor(req).by,
      history: [historyEntry(req, 'created', { amount: Number(data.amount ?? 0), note: `${Number(data.total_emis)} installments of ${Number(data.emi_amount)}` })],
      created_at: new Date(),
      updated_at: new Date(),
    };

    const batch = getBatch();
    batch.set(collections.emis().doc(id), emi);

    // Create one payment record per installment
    for (let i = 0; i < Number(data.total_emis); i++) {
      const paymentId = uuidv4();
      const dueDate = installmentDueDate(startDate,day,i);
      batch.set(collections.payments().doc(paymentId), {
        id: paymentId,
        emi_id: id,
        payment_number: i + 1,
        amount: Number(data.emi_amount),
        payment_date: dueDate,
        status: 'Remaining',
        mode: '',
        reference_id: '',
        created_at: new Date(),
        updated_at: new Date(),
      });
    }
    await batch.commit();

    res.status(201).json(emi);
  } catch (error) {
    console.error('Error creating EMI:', error);
    res.status(500).json({ error: 'Failed to create EMI' });
  }
});

// Update EMI (accepts any editable field)
router.put('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const existing = await getDocById<EMI>('emis', id);
    if (!existing) return res.status(404).json({ error: 'EMI not found' });

    const data = pickEditable(req.body);
    if(existing.invoice_id&&Object.keys(data).some(key=>!INVOICE_PLAN_FIELDS.includes(key)&&String(data[key])!==String((existing as any)[key])))return res.status(409).json({error:'This plan is linked to a sales invoice. Its customer, amount and schedule cannot be changed here'});
    if (data.product_price !== undefined || data.file_charge !== undefined) {
      data.total =
        Number(data.product_price ?? existing.product_price ?? 0) +
        Number(data.file_charge ?? existing.file_charge ?? 0);
    }
    data.city = (await customerLocation({ ...existing, ...data })).city;
    const changes = Object.keys(FIELD_LABELS)
      .filter((key) => data[key] !== undefined && String(data[key] ?? '') !== String((existing as any)[key] ?? ''))
      .map((key) => ({ field: FIELD_LABELS[key], before: (existing as any)[key] ?? '', after: data[key] ?? '' }));
    if (changes.length) {
      const statusOnly = changes.length === 1 && changes[0].field === 'Status';
      data.history = [...(existing.history || []), historyEntry(req, statusOnly ? 'status' : 'edited', { changes, note: shortText(req.body.change_reason) })].slice(-100);
    }
    data.updated_at = new Date();

    const paymentsSnapshot = await collections.payments()
      .where('emi_id', '==', id)
      .get();
    const payments = paymentsSnapshot.docs
      .map((doc) => ({ id: doc.id, ...doc.data() } as any))
      .sort((a, b) => a.payment_number - b.payment_number);
    const requestedTotal = data.total_emis === undefined
      ? Number(existing.total_emis)
      : Number(data.total_emis);

    if (!Number.isInteger(requestedTotal) || requestedTotal < 1) {
      return res.status(400).json({ error: 'total_emis must be a positive whole number' });
    }
    if (requestedTotal < payments.filter((payment) => payment.status === 'Done').length) {
      return res.status(400).json({ error: 'Cannot remove completed installments' });
    }

    const batch = getBatch();
    batch.update(collections.emis().doc(id), data);

    for (const payment of payments.filter((item) => item.payment_number > requestedTotal)) {
      batch.delete(collections.payments().doc(payment.id));
    }

    const emiAmount = Number(data.emi_amount ?? existing.emi_amount ?? 0);
    const startDate = (data.emi_start_date || existing.emi_start_date) ? toJsDate(data.emi_start_date || existing.emi_start_date) : new Date();
    for (let paymentNumber = payments.length + 1; paymentNumber <= requestedTotal; paymentNumber++) {
      const paymentId = uuidv4();
      const dueDate = installmentDueDate(startDate,Number(data.emi_date ?? existing.emi_date ?? startDate.getUTCDate()),paymentNumber-1);
      batch.set(collections.payments().doc(paymentId), {
        id: paymentId,
        emi_id: id,
        payment_number: paymentNumber,
        amount: emiAmount,
        payment_date: dueDate,
        status: 'Remaining',
        mode: '',
        reference_id: '',
        created_at: new Date(),
        updated_at: new Date(),
      });
    }

    await batch.commit();
    res.json({ ...existing, ...data, id });
  } catch (error) {
    console.error('Error updating EMI:', error);
    res.status(500).json({ error: 'Failed to update EMI' });
  }
});

// Delete EMI (and its payment records)
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const plan=await getDocById<EMI>('emis',id);
    if(!plan)return res.status(404).json({error:'Installment plan not found'});
    if(autopayLive(plan))return res.status(409).json({error:'This plan has Razorpay AutoPay. Cancel AutoPay first, or Razorpay will keep charging the customer.'});
    const paymentsSnap = await collections.payments().where('emi_id', '==', id).get();
    const batch = getBatch();
    if(plan.invoice_id){
      const invoice:any=await getDocById('invoices',plan.invoice_id);
      if(!invoice || invoice.deleted_at || invoice.installment_plan_id!==id)return res.status(409).json({error:'The linked invoice no longer matches this plan'});
      batch.update(collections.invoices().doc(plan.invoice_id),{installment_plan_id:'',sale_type:'credit',updated_at:new Date()});
    }
    paymentsSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(collections.emis().doc(id));
    await batch.commit();
    res.json({ message: plan.invoice_id ? 'Plan deleted. Invoice and received payment receipts retained; its balance is now in Credit accounts.' : 'EMI and its payments deleted' });
  } catch (error) {
    console.error('Error deleting EMI:', error);
    res.status(500).json({ error: 'Failed to delete EMI' });
  }
});

export default router;
