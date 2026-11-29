import { Router, Request, Response } from 'express';
import { collections, addDoc, updateDoc, getDocById, toJsDate, getBatch } from '../db/localdb.js';
import { v4 as uuidv4 } from 'uuid';
import { receiptSnapshot, renderReceipt } from '../paymentReceipt.js';
import { defaultBusiness } from './shop.js';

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
  receipt?: ReturnType<typeof receiptSnapshot>;
}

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
      received_at: status === 'Done' ? new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : null,
    };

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

// Get due payments
router.get('/due', async (_req: Request, res: Response) => {
  try {
    const now = new Date();
    const paymentSnapshot = await collections.payments()
      .where('status', '==', 'Remaining')
      .get();

    const duePayments = [];
    for (const payDoc of paymentSnapshot.docs) {
      const payment = payDoc.data() as Payment;
      const paymentDate = toJsDate(payment.payment_date);
      const daysOverdue = Math.floor((now.getTime() - paymentDate.getTime()) / (1000 * 60 * 60 * 24));

      const emiDoc = await collections.emis().doc(payment.emi_id).get();
      const emi = emiDoc.data();
      if (emi) {
        const customerDoc = await collections.customers().doc(emi.customer_id).get();
        const customer = customerDoc.data();
        if (customer) {
          duePayments.push({
            id: payDoc.id,
            customer_name: customer.name,
            emi_amount: payment.amount,
            due_date: payment.payment_date,
            days_overdue: daysOverdue,
          });
        }
      }
    }

    res.json(duePayments);
  } catch (error) {
    console.error('Error fetching due payments:', error);
    res.status(500).json({ error: 'Failed to fetch due payments' });
  }
});

// Get overdue payments
router.get('/overdue', async (_req: Request, res: Response) => {
  try {
    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const paymentSnapshot = await collections.payments()
      .where('status', '==', 'Remaining')
      .get();

    const overduePayments = [];
    for (const payDoc of paymentSnapshot.docs) {
      const payment = payDoc.data() as Payment;
      const paymentDate = toJsDate(payment.payment_date);

      if (paymentDate < thirtyDaysAgo) {
        const daysOverdue = Math.floor((now.getTime() - paymentDate.getTime()) / (1000 * 60 * 60 * 24));
        const emiDoc = await collections.emis().doc(payment.emi_id).get();
        const emi = emiDoc.data();
        if (emi) {
          const customerDoc = await collections.customers().doc(emi.customer_id).get();
          const customer = customerDoc.data();
          if (customer) {
            overduePayments.push({
              id: payDoc.id,
              name: customer.name,
              outstanding: emi.amount,
              days_overdue: daysOverdue,
            });
          }
        }
      }
    }

    res.json(overduePayments);
  } catch (error) {
    console.error('Error fetching overdue payments:', error);
    res.status(500).json({ error: 'Failed to fetch overdue payments' });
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

    const updateData: Partial<Payment> = {
      status,
      payment_date: payment_date || new Date(),
      updated_at: new Date(),
      received_at: status === 'Done' ? existing.received_at || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : null,
    };
    if (mode !== undefined) updateData.mode = mode;
    if (reference_id !== undefined) updateData.reference_id = reference_id;
    if (status === 'Done' && (existing.status !== 'Done' || !existing.receipt)) {
      const receipt = await snapshot({...existing,...updateData});
      if (receipt) updateData.receipt = receipt;
    } else if (status === 'Done' && existing.receipt) {
      updateData.receipt = {...existing.receipt, mode: mode ?? existing.receipt.mode, reference: reference_id ?? existing.receipt.reference};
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
