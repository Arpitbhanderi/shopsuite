import { Router, Request, Response } from 'express';
import { collections, addDoc, updateDoc, deleteDoc, getDocById } from '../db/localdb.js';
import { v4 as uuidv4 } from 'uuid';

const router = Router();

// "98765 43210", "+91 98765-43210" and "098765 43210" are the same Indian mobile.
// New and edited customers store the plain 10 digits; other numbers keep + and digits.
export function canonicalMobile(value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  const indian = digits.match(/^(?:91|0)?([6-9]\d{9})$/);
  if (indian) return indian[1];
  return (raw.startsWith('+') ? '+' : '') + digits;
}

/** Another customer already using this mobile, checked in its stored spellings. */
async function mobileOwner(mobile: string, exceptId = ''): Promise<any | null> {
  if (!mobile) return null;
  const spellings = [...new Set([mobile, /^[6-9]\d{9}$/.test(mobile) ? '+91' + mobile : '', /^[6-9]\d{9}$/.test(mobile) ? `${mobile.slice(0, 5)} ${mobile.slice(5)}` : ''].filter(Boolean))];
  for (const spelling of spellings) {
    const found = await collections.customers().where('mobile', '==', spelling).get();
    const other = found.docs.find((doc) => doc.id !== exceptId);
    if (other) return { id: other.id, ...other.data() };
  }
  return null;
}

interface Customer {
  id: string;
  name: string;
  address: string;
  mobile: string;
  email?: string;
  city?: string;
  pin_code?: string;
  gstin?: string;
  created_at: Date;
  updated_at: Date;
}

// Get all customers
router.get('/', async (_req: Request, res: Response) => {
  try {
    const snapshot = await collections.customers().orderBy('created_at', 'desc').get();
    const customers = snapshot.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));
    res.json(customers);
  } catch (error) {
    console.error('Error fetching customers:', error);
    res.status(500).json({ error: 'Failed to fetch customers' });
  }
});

// Get customer by ID
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const customer = await getDocById<Customer>('customers', id);
    if (!customer) {
      return res.status(404).json({ error: 'Customer not found' });
    }
    res.json(customer);
  } catch (error) {
    console.error('Error fetching customer:', error);
    res.status(500).json({ error: 'Failed to fetch customer' });
  }
});

// Create customer
router.post('/', async (req: Request, res: Response) => {
  try {
    const { name, address, mobile, email, city, pin_code, gstin } = req.body;
    if (!String(name ?? '').trim()) {
      return res.status(400).json({ error: 'Customer name is required' });
    }

    const customerMobile = canonicalMobile(mobile);
    const duplicate = await mobileOwner(customerMobile);
    if (duplicate) return res.status(400).json({ error: `Mobile number already exists for ${duplicate.name || 'another customer'}` });

    const id = uuidv4();
    const customer: Customer = {
      id,
      name: String(name).trim(),
      address: String(address ?? '').trim(),
      mobile: customerMobile,
      email: email || '',
      city: String(city ?? '').trim(), pin_code: String(pin_code ?? '').trim(), gstin: String(gstin ?? '').trim(),
      created_at: new Date(),
      updated_at: new Date(),
    };

    await addDoc<Customer>('customers', customer);
    res.status(201).json(customer);
  } catch (error) {
    console.error('Error creating customer:', error);
    res.status(500).json({ error: 'Failed to create customer' });
  }
});

// Update customer
router.put('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const { name, address, mobile, email, city, pin_code, gstin } = req.body;

    const existing = await getDocById<Customer>('customers', id);
    if (!existing) {
      return res.status(404).json({ error: 'Customer not found' });
    }

    const nextName = String(name ?? existing.name ?? '').trim();
    if (!nextName) return res.status(400).json({ error: 'Customer name is required' });
    // An untouched old spelling stays as it is; a changed number is standardised and checked.
    const nextMobile = mobile === undefined || String(mobile).trim() === String(existing.mobile ?? '').trim() ? String(existing.mobile ?? '').trim() : canonicalMobile(mobile);
    if (nextMobile !== String(existing.mobile ?? '').trim()) {
      const duplicate = await mobileOwner(nextMobile, id);
      if (duplicate) return res.status(400).json({ error: `Mobile number already exists for ${duplicate.name || 'another customer'}` });
    }

    const updateData = {
      name: nextName,
      address: String(address ?? existing.address ?? '').trim(),
      mobile: nextMobile,
      email: email ?? existing.email ?? '',
      city: String(city ?? existing.city ?? '').trim(), pin_code: String(pin_code ?? existing.pin_code ?? '').trim(), gstin: String(gstin ?? existing.gstin ?? '').trim(),
      updated_at: new Date(),
    };

    await updateDoc('customers', id, updateData);
    res.json({ ...existing, ...updateData, id });
  } catch (error) {
    console.error('Error updating customer:', error);
    res.status(500).json({ error: 'Failed to update customer' });
  }
});

// Delete customer
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id);
    const [invoices, emis] = await Promise.all([collections.invoices(), collections.emis()].map(async (ref) => (await ref.where('customer_id', '==', id).get()).docs.map((doc) => doc.data())));
    if (invoices.some((item) => !item.deleted_at) || emis.length) return res.status(409).json({ error: 'This customer has saved sales or installment plans. Keep the customer to preserve account history.' });
    await deleteDoc('customers', id);
    res.json({ message: 'Customer deleted' });
  } catch (error) {
    console.error('Error deleting customer:', error);
    res.status(500).json({ error: 'Failed to delete customer' });
  }
});

export default router;
