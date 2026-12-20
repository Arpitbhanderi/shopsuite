import { creditBill } from '../creditPayments.js';
import { receiveSerials } from '../serials.js';
import { creditAccounts } from '../khataLedger.js';
import { normalizeLines, totals } from './documents.js';
import { Router } from 'express';
import { addDoc, updateDoc, getDocById, getAllDocs, getBatch, collections } from '../db/localdb.js';
import { v4 as uuid } from 'uuid';

const router = Router();
const num = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0;
const date = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const paymentDefaults = { bank_name: 'Demo Bank', bank_branch: 'Demo Town', bank_account: '000000000000', bank_ifsc: 'DEMO0000000', payment_qr: '', upi_id: '', upi_name: '' };
export const defaultBusiness = { name: 'ShopSuite Demo Store', name_gu: 'શોપસ્યુટ ડેમો સ્ટોર', address: 'મુખ્ય બજાર, ડેમો નગર, ગુજરાત - 000000', address_en: 'Main Market, Demo Town, Gujarat - 000000', phone: '+91 90000 00000', gstin: '24AAAAA0000A1Z8', email: '', invoice_prefix: 'INV', estimate_prefix: 'EST', terms: 'Warranty as per manufacturer policy. Please retain this bill.' };
Object.assign(defaultBusiness, paymentDefaults);
router.get('/settings', async (_req, res) => { const saved = await getDocById<any>('shop_settings', 'business'); res.json({ ...defaultBusiness, ...saved, address_en: saved?.address_en || defaultBusiness.address_en }); });
router.put('/settings', async (req, res) => {
  const data = { ...defaultBusiness, ...await getDocById<any>('shop_settings', 'business') } as Record<string, any>;
  for (const key of Object.keys(defaultBusiness)) if (typeof req.body[key] === 'string') data[key] = req.body[key].trim();
  if (!data.name) return res.status(400).json({ error: 'Shop name is required' });
  if (data.upi_id && !/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test(data.upi_id)) return res.status(400).json({ error: 'Enter a UPI ID like shopname@okaxis, or leave it empty' });
  if (data.gstin && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(data.gstin.toUpperCase())) return res.status(400).json({ error: 'The GST number should have 15 characters, like 24ABCDE1234F1Z5' });
  if (data.gstin) data.gstin = data.gstin.toUpperCase();
  if (data.payment_qr) {
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data.payment_qr);
    if (!match || data.payment_qr.length > 350_000) return res.status(400).json({ error: 'Upload a PNG, JPEG or WebP QR image smaller than 250 KB' });
    // atob/Uint8Array work in Node and in the browser engine (Firebase mode has no Buffer).
    const bytes = Uint8Array.from(atob(match[2]), (character) => character.charCodeAt(0));
    const starts = (signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
    const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
    const valid = match[1] === 'png' ? starts([137,80,78,71,13,10,26,10]) : match[1] === 'jpeg' ? starts([255,216,255]) : ascii(0,4) === 'RIFF' && ascii(8,12) === 'WEBP';
    if (!valid) return res.status(400).json({ error: 'The QR image is invalid. Choose a PNG, JPEG or WebP image.' });
  }
  await addDoc('shop_settings', { ...data, id: 'business' }); res.json(data);
});
export async function nextDocumentNumber(kind: string) {
  const settings: any = { ...defaultBusiness, ...await getDocById<any>('shop_settings', 'business') };
  const prefix = kind === 'credit' ? 'CDS' : kind === 'estimates' ? settings.estimate_prefix : settings.invoice_prefix;
  const docs = await getAllDocs<any>(kind === 'estimates' ? 'estimates' : 'invoices');
  let sequence = 0;
  for (const doc of docs) if (String(doc.number).startsWith(prefix + '-')) {
    const suffix = Number(String(doc.number).slice(prefix.length + 1));
    if (suffix > sequence && suffix < 1000000) sequence = suffix;
  }
  return `${prefix}-${String(sequence + 1).padStart(4, '0')}`;
}
router.get('/next-number/:kind', async (req, res) => { res.json({ number: await nextDocumentNumber(req.params.kind) }); });
router.get('/overview', async (_req, res) => {
  const [allInvoices, allProducts, customers, repairs, purchases, ledger] = await Promise.all(['invoices', 'products', 'customers', 'repairs', 'purchases', 'khata_entries'].map((name) => getAllDocs<any>(name)));
  const invoices = allInvoices.filter((item) => !item.deleted_at && !item.emi_id && !item.returned_at);
  const products = allProducts.filter((item) => !item.deleted_at);
  const sum = (items: any[], field: string) => items.reduce((total, item) => total + num(item[field]), 0);
  const todayInvoices = invoices.filter((item) => item.issue_date === date());
  const accountIds=new Set(customers.map(c=>c.id));
  const khata=creditAccounts(customers,allInvoices,[],ledger);
  const outstanding = [...invoices.filter(item=>!creditBill(item)||!accountIds.has(item.customer_id)),...khata.flatMap(a=>a.invoices.map((bill:any)=>({...bill,customer_name:a.name})))].filter(item=>num(item.remaining_amount)>0);
  res.json({ sales_today: todayInvoices.reduce((n,i)=>n+num(i.total)-num(i.returned_total),0), collected_today: sum(todayInvoices, 'paid_amount'), sales_total: invoices.reduce((n,i)=>n+num(i.total)-num(i.returned_total),0), outstanding: sum(outstanding, 'remaining_amount'), customer_count: customers.length, product_count: products.length, invoice_count: invoices.length, stock_value: products.reduce((total, item) => total + num(item.stock) * num(item.cost_price), 0), low_stock: products.filter((item) => num(item.stock) <= num(item.reorder_level ?? 5)), overdue: outstanding.filter((item) => item.due_date && item.due_date < date()), recent_invoices: invoices.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 8), repairs_open: repairs.filter((item) => !['Delivered', 'Cancelled'].includes(item.status)).length, purchase_total: sum(purchases, 'total') });
});
router.get('/credit-accounts', async (_req, res) => {
  const [customers,invoices,payments,entries]=await Promise.all(['customers','invoices','invoice_payments','khata_entries'].map(name=>getAllDocs<any>(name)));
  res.json(creditAccounts(customers,invoices,payments,entries));
});
router.get('/purchases', async (_req, res) => { res.json(await getAllDocs('purchases')); });
router.post('/purchases', async (req, res) => {
  const { supplier, reference, lines } = req.body;
  if (!String(supplier || '').trim() || !Array.isArray(lines) || !lines.length) return res.status(400).json({ error: 'Supplier and at least one purchase item are required' });
  const payment = Number(req.body.amount_paid || 0);
  if (!Number.isFinite(payment) || payment < 0 || !['Cash','UPI','Card','Bank transfer','Mandate'].includes(req.body.payment_mode || 'Cash')) return res.status(400).json({ error: 'Enter a valid supplier payment and mode' });
  const id = uuid(); const batch = getBatch(); const quantities = new Map<string, number>();
  let total = 0;
  for (const line of lines) {
    if (!line.product_id || !Number.isFinite(Number(line.quantity)) || num(line.quantity) <= 0 || !Number.isFinite(Number(line.cost_price)) || num(line.cost_price) < 0) return res.status(400).json({ error: 'Select a product and valid purchase quantity and cost' });
    // Supplier trade discount on the line, in rupees (e.g. 8.25% of quantity x rate).
    if (!Number.isFinite(Number(line.discount ?? 0)) || num(line.discount) < 0 || num(line.discount) > num(line.quantity) * num(line.cost_price) + 0.000001) return res.status(400).json({ error: 'A line discount cannot be negative or more than the line amount' });
    quantities.set(line.product_id, (quantities.get(line.product_id) || 0) + num(line.quantity));
    total += num(line.quantity) * num(line.cost_price);
  }

  for (const [productId, quantity] of quantities) {
    const product: any = await getDocById('products', productId);
    if (!product || product.deleted_at) return res.status(400).json({ error: 'A purchase product no longer exists' });
    const latest = lines.filter((line: any) => line.product_id === productId).at(-1);
    // Cost price is what one unit really cost after the supplier's discount.
    const netCost = Math.round(((num(latest.quantity) * num(latest.cost_price) - num(latest.discount)) / num(latest.quantity)) * 100) / 100;
    batch.update(collections.products().doc(productId), { stock: num(product.stock) + quantity, cost_price: netCost, updated_at: new Date() });
    const movementId = uuid(); batch.set(collections.stockMovements().doc(movementId), { id: movementId, product_id: productId, product_name: product.name, quantity, reason: 'Purchase', reference: String(reference || ''), date: req.body.date || date(), created_at: new Date() });
  }
  if(lines.some((line:any)=>!Number.isFinite(Number(line.gst_rate ?? 0)) || Number(line.gst_rate ?? 0)<0 || Number(line.gst_rate ?? 0)>100))return res.status(400).json({error:'Enter a GST rate between 0 and 100'});
  const normalized = normalizeLines(await Promise.all(lines.map(async (line: any) => {const product:any=await getDocById('products',line.product_id);return {...line,description:product.name,rate:line.cost_price,discount:num(line.discount),hsn_code:line.hsn_code || product.hsn_code || '',gst_rate:line.gst_rate ?? 0};})));
  const summary = totals(normalized);
  // "Round off" printed on supplier bills (e.g. -0.68 to reach a whole rupee).
  const roundOff = Number(req.body.round_off ?? 0);
  if (!Number.isFinite(roundOff) || Math.abs(roundOff) > 10) return res.status(400).json({ error: 'Round off must be between -10 and 10 rupees' });
  const purchaseTotal = Math.round((summary.total + roundOff) * 100) / 100;
  if(payment>purchaseTotal)return res.status(400).json({error:'Supplier payment cannot exceed purchase total'});
  const names = new Map<string, string>();
  for (const line of normalized) if (line.product_id) names.set(line.product_id, line.description);
  const documentType = ['bill', 'challan'].includes(req.body.document_type) ? req.body.document_type : 'bill';
  const purchase = { ...summary, document_type: documentType, scanned: req.body.scanned === true, supplier_gstin: String(req.body.supplier_gstin || ''), gst_type: req.body.gst_type || 'unspecified', id, supplier: String(supplier).trim(), reference: String(reference || ''), date: req.body.date || date(), lines: normalized.map(line=>({...line,cost_price:line.rate})), round_off: Math.round(roundOff * 100) / 100, total: purchaseTotal, created_at: new Date() };
  if (payment > 0) { const receiptId = uuid(); batch.set(collections.supplierPayments().doc(receiptId), { id: receiptId, purchase_id: id, supplier: purchase.supplier, amount: Number(payment.toFixed(2)), mode: req.body.payment_mode || 'Cash', date: purchase.date, reference: purchase.reference, created_at: new Date() }); }
  const serialIssue = await receiveSerials(batch, purchase, normalized.map((line: any) => ({ ...line, cost_price: Math.round(((line.quantity * line.rate - line.discount) / line.quantity) * 100) / 100 })), names);
  if (serialIssue) return res.status(400).json({ error: serialIssue });
  batch.set(collections.purchases().doc(id), purchase); await batch.commit(); res.status(201).json(purchase);
});
router.get('/stock-movements', async (_req, res) => { res.json(await getAllDocs('stock_movements')); });
router.post('/stock-adjustments', async (req, res) => {
  const product: any = await getDocById('products', String(req.body.product_id));
  const quantity = Number(req.body.quantity);
  if (!product || product.deleted_at || !Number.isFinite(quantity) || !quantity || num(product.stock) + quantity < 0 || !String(req.body.reason || '').trim()) return res.status(400).json({ error: 'Choose a product, reason and stock change that leaves stock at zero or above' });
  const id = uuid(); const batch = getBatch();
  batch.update(collections.products().doc(product.id), { stock: num(product.stock) + quantity, updated_at: new Date() });
  batch.set(collections.stockMovements().doc(id), { id, product_id: product.id, product_name: product.name, quantity, reason: String(req.body.reason), reference: String(req.body.reference || ''), date: date(), created_at: new Date() });
  await batch.commit(); res.status(201).json({ id, stock: num(product.stock) + quantity });
});
router.get('/repairs', async (_req, res) => { res.json(await getAllDocs('repairs')); });
const repairStatuses = ['Received', 'Diagnosing', 'Awaiting parts', 'Ready', 'Delivered', 'Cancelled'];
router.post('/repairs', async (req, res) => {
  if (!String(req.body.customer_name || '').trim() || !String(req.body.device || '').trim() || !String(req.body.issue || '').trim()) return res.status(400).json({ error: 'Customer, device and reported problem are required' });
  const repair = { id: uuid(), number: `JOB-${Date.now()}`, customer_id: String(req.body.customer_id || ''), customer_name: String(req.body.customer_name), mobile: String(req.body.mobile || ''), device: String(req.body.device), serial_number: String(req.body.serial_number || ''), issue: String(req.body.issue), accessories: String(req.body.accessories || ''), warranty: Boolean(req.body.warranty), estimate: Math.max(0, num(req.body.estimate)), promised_date: String(req.body.promised_date || ''), notes: String(req.body.notes || ''), status: 'Received', date: date(), created_at: new Date() };
  await addDoc('repairs', repair); res.status(201).json(repair);
});
router.put('/repairs/:id', async (req, res) => {
  const repair: any = await getDocById('repairs', req.params.id);
  if (!repair) return res.status(404).json({ error: 'Repair job not found' });
  if (!repairStatuses.includes(req.body.status)) return res.status(400).json({ error: 'Choose a valid repair status' });
  const updated = { status: req.body.status, notes: String(req.body.notes ?? repair.notes), estimate: Math.max(0, num(req.body.estimate ?? repair.estimate)), promised_date: String(req.body.promised_date ?? repair.promised_date), updated_at: new Date() };
  await updateDoc('repairs', repair.id, updated); res.json({ ...repair, ...updated });
});
export default router;
