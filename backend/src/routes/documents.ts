import { allocateCreditPayment, creditBill, paise } from '../creditPayments.js';
import { cleanSerials, moveSoldSerials } from '../serials.js';
import { creditAccounts } from '../khataLedger.js';
import { khataKey, normalizeKhataText, validateKhataRow, type KhataRow } from '../khataImport.js';
import { installmentDueDate } from '../installments.js';
import { actor, historyEntry, collectionMethod, autopayLive, shortText } from '../installmentHistory.js';
import { defaultBusiness, nextDocumentNumber } from './shop.js';
import { Router, Request, Response } from 'express';
import { collections, addDoc, getAllDocs, getDocById, updateDoc, getBatch } from '../db/localdb.js';
import { toJsDate } from '../db/localdb.js';
import { v4 as uuidv4 } from 'uuid';
import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import QRCode from 'qrcode';

const router = Router();
export const validUpiId = (value: unknown) =>
  /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test(String(value || '').trim());
/** Standard UPI deep link (NPCI): payee address, name, amount in rupees, note. */
export function upiLink(upiId: string, name: string, amount: number, note: string) {
  const params = new URLSearchParams({
    pa: upiId.trim(),
    pn: String(name || '').slice(0, 50),
    am: amount.toFixed(2),
    cu: 'INR',
    tn: `Bill ${note}`.slice(0, 50),
  });
  // Some UPI apps do not decode %40 in the payee address, so "@" stays literal.
  return 'upi://pay?' + params.toString().replace(/\+/g, '%20').replace(/%40/g, '@');
}
// Serialize catalogue and document writes so concurrent sales cannot oversell stock.
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

type Line = {
  id?: string;
  product_id?: string;
  description: string;
  details?: string;
  product_number?: string;
  model_number?: string;
  serial_number?: string;
  /** Per-unit serials picked from stock (sales) or received (purchases). */
  serials?: string[];
  warranty_months?: number;
  quantity: number;
  unit?: string;
  rate: number;
  discount: number;
  gst_rate: number;
  price_includes_gst?: boolean;
  taxable_amount?: number;
  tax_amount?: number;
  bill_discount?: number;
  line_total: number;
};

function number(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character] || character,
  );
}

function shortUnit(value: unknown): string {
  const unit = String(value ?? '').trim();
  const abbreviations: Record<string, string> = {
    nos: 'pc',
    item: 'pc',
    items: 'pc',
    piece: 'pc',
    pieces: 'pc',
    pcs: 'pc',
    box: 'bx',
    boxes: 'bx',
    roll: 'rl',
    rolls: 'rl',
    set: 'set',
    sets: 'set',
    mtr: 'm',
    meter: 'm',
    metre: 'm',
    kg: 'kg',
    ltr: 'l',
    litre: 'l',
    liter: 'l',
  };
  return abbreviations[unit.toLowerCase()] ?? unit;
}

export function normalizeLines(lines: unknown): Line[] {
  if (!Array.isArray(lines)) return [];
  return lines.map((line: any) => {
    const quantity = Math.max(0, number(line.quantity, 1));
    const rate = Math.max(0, number(line.rate));
    const discount = Math.min(Math.max(0, number(line.discount)), quantity * rate);
    const gstRate = Math.min(100, Math.max(0, number(line.gst_rate)));
    const taxable = Math.max(0, quantity * rate - discount);
    return {
      id: line.id || uuidv4(),
      product_id: line.product_id || undefined,
      description: String(line.description || '').trim(),
      details: String(line.details || '').trim(),
      product_number: line.product_number === undefined ? undefined : String(line.product_number).trim(),
      model_number: line.model_number === undefined ? undefined : String(line.model_number).trim(),
      serial_number: line.serial_number === undefined ? undefined : String(line.serial_number).trim(),
      serials: cleanSerials(line.serials),
      hsn_code: String(line.hsn_code || ''),
      warranty_months: line.warranty_months === undefined ? undefined : Math.max(0, number(line.warranty_months)),
      cost_price: Math.max(0, number(line.cost_price)),
      quantity,
      unit: line.unit === undefined ? undefined : String(line.unit).trim(),
      rate,
      discount,
      gst_rate: gstRate,
      price_includes_gst: line.price_includes_gst !== false,
      line_total: Number((taxable + (taxable * gstRate) / 100).toFixed(2)),
    };
  });
}

export function totals(lines: Line[], documentDiscount = 0) {
  const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
  const gross = lines.reduce((sum, line) => sum + line.quantity * line.rate - line.discount, 0);
  const discount = Math.min(Math.max(0, documentDiscount), gross);
  const factor = gross ? 1 - discount / gross : 1;
  let subtotal = 0,
    taxableTotal = 0,
    taxTotal = 0;
  for (const line of lines) {
    const base = Math.max(0, line.quantity * line.rate - line.discount);
    const originalTaxable = line.price_includes_gst ? base / (1 + line.gst_rate / 100) : base;
    subtotal += originalTaxable;
    line.bill_discount = round(base * (1 - factor));
    if (line.price_includes_gst) {
      // GST-included price: the price the customer sees is the line total. Work
      // the taxable value back from it and let GST be the difference, so
      // taxable + GST always adds up to the entered price (no stray paisa).
      line.line_total = round(base * factor);
      line.taxable_amount = round(line.line_total / (1 + line.gst_rate / 100));
      line.tax_amount = round(line.line_total - line.taxable_amount);
    } else {
      line.taxable_amount = round(originalTaxable * factor);
      line.tax_amount = round((line.taxable_amount * line.gst_rate) / 100);
      line.line_total = round(line.taxable_amount + line.tax_amount);
    }
    taxableTotal += line.taxable_amount;
    taxTotal += line.tax_amount;
  }
  return {
    subtotal: round(subtotal),
    taxable_total: round(taxableTotal),
    tax_total: round(taxTotal),
    total: round(taxableTotal + taxTotal),
  };
}

function validateDocument(body: any, kind: 'invoice' | 'estimate') {
  if (
    kind === 'estimate' &&
    body.status !== undefined &&
    !['pending', 'accepted', 'denied', 'draft'].includes(body.status)
  )
    return { error: 'Choose Pending, Accepted or Denied for the quotation status' };
  if (
    !Array.isArray(body.lines) ||
    body.lines.some(
      (line: any) =>
        !line ||
        !Number.isFinite(Number(line.quantity)) ||
        Number(line.quantity) <= 0 ||
        !Number.isFinite(Number(line.rate)) ||
        Number(line.rate) < 0 ||
        !Number.isFinite(Number(line.discount ?? 0)) ||
        Number(line.discount ?? 0) < 0 ||
        !Number.isFinite(Number(line.gst_rate ?? 0)) ||
        Number(line.gst_rate ?? 0) < 0 ||
        Number(line.gst_rate ?? 0) > 100,
    )
  )
    return { error: 'Enter valid quantities, rates, discounts' };
  const lines = normalizeLines(body.lines);
  if (!lines.length || lines.some((line) => !line.description || line.quantity <= 0)) {
    return { error: `${kind} requires at least one described line item` };
  }
  const summary = totals(lines, number(body.discount));
  return {
    value: {
      id: uuidv4(),
      number: String(body.number || `${kind === 'invoice' ? 'INV' : 'EST'}-${Date.now()}`),
      customer_id: body.customer_id || undefined,
      customer_name: String(body.customer_name || '').trim(),
      customer_mobile: String(body.customer_mobile || ''),
      customer_address: String(body.customer_address || ''),
      sale_type: ['credit', 'bajaj', 'installment'].includes(body.sale_type) ? body.sale_type : 'cash',
      finance_reference: String(body.finance_reference || '').trim(),
      installment_plan_id: '',
      gst_type: ['cgst_sgst', 'igst'].includes(body.gst_type) ? body.gst_type : 'unspecified',
      show_gst_details: typeof body.show_gst_details === 'boolean' ? body.show_gst_details : undefined,
      title: String(body.title || (kind === 'invoice' ? 'Invoice' : 'Quotation')),
      issue_date: String(body.issue_date || new Date().toISOString().slice(0, 10)),
      valid_until: body.valid_until || undefined,
      due_date: String(body.due_date || ''),
      terms: String(body.terms || ''),
      salesperson: String(body.salesperson || ''),
      payment_status: 'pending',
      status:
        kind === 'estimate'
          ? ['accepted', 'denied'].includes(body.status)
            ? body.status
            : 'pending'
          : body.status || 'issued',
      discount: Math.min(
        Math.max(0, number(body.discount)),
        lines.reduce((sum, line) => sum + line.quantity * line.rate - line.discount, 0),
      ),
      notes: String(body.notes || ''),
      ...summary,
      down_payment: 0,
      financed_amount: 0,
      paid_amount: 0,
      remaining_amount: summary.total,
      lines,
      created_at: new Date(),
      updated_at: new Date(),
    },
  };
}

async function saveInvoice(
  invoice: any,
  previous?: any,
  remove = false,
  receipt?: any,
  installment?: { plan: any; payments: any[] },
): Promise<string | null> {
  const quantities = new Map<string, number>();
  for (const line of invoice.lines)
    if (line.product_id) quantities.set(line.product_id, (quantities.get(line.product_id) || 0) + line.quantity);
  if (previous)
    for (const line of previous.lines || [])
      if (line.product_id) quantities.set(line.product_id, (quantities.get(line.product_id) || 0) - line.quantity);
  const batch = getBatch();
  for (const [id, quantity] of quantities) {
    const product: any = await getDocById('products', id);
    if (!product || (product.deleted_at && quantity > 0)) return 'A selected product no longer exists';
    if (number(product.stock) < quantity)
      return `Insufficient stock for ${product.name}: ${product.stock} available, ${quantity} requested`;
    batch.update(collections.products().doc(id), { stock: number(product.stock) - quantity, updated_at: new Date() });
    if (quantity) {
      const movementId = uuidv4();
      batch.set(collections.stockMovements().doc(movementId), {
        id: movementId,
        product_id: id,
        product_name: product.name,
        quantity: -quantity,
        reason: remove
          ? 'Invoice deleted'
          : invoice.returned_at
            ? 'Sales return'
            : previous
              ? 'Invoice edited'
              : 'Sale',
        reference: invoice.number || previous?.number || '',
        date: new Date().toISOString().slice(0, 10),
        created_at: new Date(),
      });
    }
  }
  const serialIssue = await moveSoldSerials(batch, invoice, previous, remove);
  if (serialIssue) return serialIssue;
  batch.set(collections.invoices().doc(invoice.id), remove ? { ...previous, deleted_at: new Date() } : invoice);
  if (remove && previous?.installment_plan_id) {
    const payments = await collections.payments().where('emi_id', '==', previous.installment_plan_id).get();
    for (const payment of payments.docs) batch.delete(payment.ref);
    batch.delete(collections.emis().doc(previous.installment_plan_id));
  }
  for (const payment of Array.isArray(receipt) ? receipt : receipt ? [receipt] : [])
    batch.set(collections.invoicePayments().doc(payment.id), payment);
  if (installment) {
    batch.set(collections.emis().doc(installment.plan.id), installment.plan);
    for (const payment of installment.payments) batch.set(collections.payments().doc(payment.id), payment);
  }
  await batch.commit();
  return null;
}

async function prepareDocument(doc: any, collection: string, excludeId = '') {
  doc.number = String(doc.number).trim();
  const records = await getAllDocs<any>(collection);
  if (
    records.some(
      (item) =>
        !item.deleted_at && item.id !== excludeId && String(item.number).toLowerCase() === doc.number.toLowerCase(),
    )
  )
    return 'This document number is already in use';
  if (doc.customer_id) {
    const customer: any = await getDocById('customers', doc.customer_id);
    if (!customer) return 'Customer not found';
    doc.customer_name = customer.name;
    doc.customer_mobile = customer.mobile;
    doc.customer_address = [customer.address, customer.city, customer.pin_code].filter(Boolean).join(', ');
    doc.customer_city = customer.city || '';
    doc.customer_pin_code = customer.pin_code || '';
    doc.customer_gstin = customer.gstin || '';
  }
  if (['credit', 'bajaj', 'installment'].includes(doc.sale_type) && !doc.customer_id)
    return 'Select or add a customer for credit, finance or installments';
  for (const line of doc.lines) {
    const product: any = line.product_id ? await getDocById('products', line.product_id) : null;
    if (product) {
      line.unit ??= product.unit || 'Nos';
      line.hsn_code = line.hsn_code || product.hsn_code || '';
      line.cost_price = number(product.cost_price);
      line.warranty_months ??= number(product.warranty_months);
      line.product_number ??= product.sku || '';
      line.model_number ??= product.model_number || '';
      line.serial_number ??= product.serial_number || '';
    }
    line.unit ??= 'Nos';
  }
  return null;
}
router.post('/invoices/:id/return', async (req, res) => {
  const invoice: any = await getDocById('invoices', String(req.params.id));
  if (!invoice || invoice.deleted_at) return res.status(404).json({ error: 'Invoice not found' });
  if (invoice.returned_at || invoice.returned_total || invoice.emi_id || invoice.installment_plan_id)
    return res.status(409).json({ error: 'This invoice cannot be returned from sales' });
  if (!String(req.body.reason || '').trim()) return res.status(400).json({ error: 'Enter the return reason' });
  const creditNote = {
    id: uuidv4(),
    number: `RET-${Date.now()}`,
    invoice_id: invoice.id,
    invoice_number: invoice.number,
    customer_id: invoice.customer_id || '',
    customer_name: invoice.customer_name || 'Walk-in customer',
    amount: number(invoice.total),
    tax_amount: number(invoice.tax_total),
    gst_type: invoice.gst_type || 'unspecified',
    customer_gstin: invoice.customer_gstin || '',
    customer_mobile: invoice.customer_mobile || '',
    customer_address: invoice.customer_address || '',
    lines: invoice.lines.map((line: any, index: number) => ({ ...line, index, amount: line.line_total })),
    refund_amount: number(invoice.paid_amount),
    reason: String(req.body.reason),
    mode: String(req.body.mode || 'Cash'),
    date: String(req.body.date || new Date().toISOString().slice(0, 10)),
    created_at: new Date(),
  };
  const error = await saveInvoice(
    {
      ...invoice,
      lines: [],
      original_lines: invoice.lines,
      remaining_amount: 0,
      returned_total: number(invoice.total),
      returned_tax: number(invoice.tax_total),
      status: 'cancelled',
      returned_at: new Date(),
      return_id: creditNote.id,
    },
    invoice,
  );
  if (error) return res.status(400).json({ error });
  await addDoc('sales_returns', creditNote);
  res.status(201).json(creditNote);
});
router.get('/sales-returns', async (_req, res) => {
  res.json(await getAllDocs('sales_returns'));
});
router.put('/invoices/:id', async (req, res) => {
  const previous: any = await getDocById('invoices', String(req.params.id));
  if (!previous || previous.deleted_at) return res.status(404).json({ error: 'Invoice not found' });
  if (previous.returned_at || previous.returned_total)
    return res.status(409).json({ error: 'Returned invoices are retained as return records' });
  if (previous.emi_id || previous.installment_plan_id)
    return res.status(409).json({ error: 'Manage this invoice from its installment plan' });
  const result = validateDocument({ ...previous, ...req.body }, 'invoice');
  if ('error' in result) return res.status(400).json(result);
  const invoice = {
    ...previous,
    ...result.value,
    id: previous.id,
    created_at: previous.created_at,
    paid_amount: number(previous.paid_amount),
  };
  let settlement: any;
  if (invoice.sale_type === 'bajaj') {
    invoice.down_payment =
      previous.sale_type === 'bajaj'
        ? number(previous.down_payment, number(previous.paid_amount))
        : number(previous.paid_amount);
    if (invoice.total < invoice.down_payment)
      return res.status(400).json({ error: 'Invoice total cannot be below the customer down payment' });
    invoice.financed_amount = Number((invoice.total - invoice.down_payment).toFixed(2));
    const adjustment = Number((invoice.total - number(previous.paid_amount)).toFixed(2));
    if (adjustment)
      settlement = {
        id: uuidv4(),
        invoice_id: invoice.id,
        customer_id: invoice.customer_id || '',
        amount: adjustment,
        mode: 'Bank transfer',
        payment_date: new Date().toISOString().slice(0, 10),
        notes: 'Bajaj Finance settlement adjustment',
        created_at: new Date(),
      };
    invoice.paid_amount = invoice.total;
  }
  // Bills saved before the GST-included rounding fix could total up to 1 paisa per
  // item more; a full payment of that old total must not block editing the bill.
  const overpaid = Number((invoice.paid_amount - invoice.total).toFixed(2));
  if (overpaid > 0 && overpaid > 0.01 * Math.max(1, invoice.lines.length) + 1e-9)
    return res.status(400).json({ error: 'Invoice total cannot be below payments already received' });
  invoice.remaining_amount = Math.max(0, Number((invoice.total - invoice.paid_amount).toFixed(2)));
  invoice.payment_status = invoice.remaining_amount === 0 ? 'paid' : invoice.paid_amount > 0 ? 'partial' : 'pending';
  const issue = await prepareDocument(invoice, 'invoices', invoice.id);
  if (issue) return res.status(400).json({ error: issue });
  const error = await saveInvoice(invoice, previous, false, settlement);
  if (error) return res.status(400).json({ error });
  res.json(invoice);
});
router.delete('/invoices/:id', async (req, res) => {
  const previous: any = await getDocById('invoices', String(req.params.id));
  if (!previous || previous.deleted_at) return res.status(404).json({ error: 'Invoice not found' });
  if (previous.returned_at || previous.returned_total)
    return res.status(409).json({ error: 'Returned invoices are retained as return records' });
  if (previous.emi_id) return res.status(409).json({ error: 'Manage this invoice from its installment plan' });
  if (previous.installment_plan_id && autopayLive(await getDocById('emis', previous.installment_plan_id)))
    return res
      .status(409)
      .json({
        error:
          "This invoice's installment plan has Razorpay AutoPay. Cancel AutoPay on the plan first, or Razorpay will keep charging the customer.",
      });
  const error = await saveInvoice({ id: previous.id, lines: [] }, previous, true);
  if (error) return res.status(400).json({ error });
  if (previous.source_estimate_id)
    await updateDoc('estimates', previous.source_estimate_id, { status: 'pending', invoice_id: null });
  res.json({ message: 'Invoice deleted and stock restored. Payment history retained with the deleted record.' });
});
router.put('/estimates/:id', async (req, res) => {
  const previous: any = await getDocById('estimates', String(req.params.id));
  if (!previous || previous.deleted_at) return res.status(404).json({ error: 'Estimate not found' });
  if (previous.status === 'converted')
    return res.status(409).json({ error: 'This estimate has already become an invoice. Edit the invoice instead.' });
  const result = validateDocument({ ...previous, ...req.body }, 'estimate');
  if ('error' in result) return res.status(400).json(result);
  const doc = { ...previous, ...result.value, id: previous.id, created_at: previous.created_at };
  const issue = await prepareDocument(doc, 'estimates', doc.id);
  if (issue) return res.status(400).json({ error: issue });
  await updateDoc('estimates', doc.id, doc);
  res.json(doc);
});
router.delete('/estimates/:id', async (req, res) => {
  const doc: any = await getDocById('estimates', String(req.params.id));
  if (!doc || doc.deleted_at) return res.status(404).json({ error: 'Estimate not found' });
  await updateDoc('estimates', doc.id, { deleted_at: new Date() });
  res.json({ message: 'Estimate deleted' });
});
router.delete('/products/:id', async (req, res) => {
  const doc: any = await getDocById('products', String(req.params.id));
  if (!doc || doc.deleted_at) return res.status(404).json({ error: 'Product not found' });
  await updateDoc('products', doc.id, { deleted_at: new Date() });
  res.json({ message: 'Product removed from the catalogue; saved bills retain their item details' });
});

router.get('/invoices', async (req: Request, res: Response) => {
  const invoices: any[] = await getAllDocs('invoices');
  invoices.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  res.json(invoices.filter((invoice) => req.query.include_deleted === '1' || !invoice.deleted_at));
});

// preview: render the bill without saving. check: validate it and return the bill and plan as they would
// be saved, so Razorpay AutoPay can be set up before the bill is saved.
async function createInvoice(req: Request, res: Response, preview = false, check = false) {
  const result = validateDocument(req.body, 'invoice');
  if ('error' in result) return res.status(400).json(result);
  const fileCharge = Number(req.body.installment_file_charge ?? 0);
  if (result.value.sale_type === 'installment') {
    if (!Number.isFinite(fileCharge) || fileCharge < 0)
      return res.status(400).json({ error: 'Enter a valid non-negative file charge' });
    if (fileCharge > 0) {
      const fee = Number(fileCharge.toFixed(2));
      result.value.lines.push({
        ...normalizeLines([{ description: 'Installment file charge', quantity: 1, rate: fee, gst_rate: 0 }])[0],
        taxable_amount: fee,
        tax_amount: 0,
        bill_discount: 0,
        line_total: fee,
      });
      for (const key of ['subtotal', 'taxable_total', 'total'] as const)
        result.value[key] = Number((result.value[key] + fee).toFixed(2));
    }
  }
  if (!String(req.body.number || '').trim())
    result.value.number = await nextDocumentNumber(result.value.sale_type === 'credit' ? 'credit' : 'invoices');
  const issue = await prepareDocument(result.value, 'invoices', preview ? String(req.body.id || '') : '');
  if (issue) return res.status(400).json({ error: issue });
  const paid = Number(number(req.body.initial_payment).toFixed(2));
  if (paid < 0 || paid > result.value.total)
    return res.status(400).json({ error: 'Amount received must be between zero and the invoice total' });
  result.value.paid_amount = paid;
  result.value.remaining_amount = Number((result.value.total - paid).toFixed(2));
  result.value.payment_status = paid === result.value.total ? 'paid' : paid > 0 ? 'partial' : 'pending';
  let receipt: any =
    paid > 0
      ? {
          id: uuidv4(),
          invoice_id: result.value.id,
          customer_id: result.value.customer_id || '',
          amount: paid,
          mode: String(req.body.payment_mode || 'Cash'),
          payment_date: result.value.issue_date,
          notes: 'Received at sale',
          created_at: new Date(),
        }
      : undefined;
  if (result.value.sale_type === 'bajaj') {
    const financed = Number((result.value.total - paid).toFixed(2));
    result.value.down_payment = paid;
    result.value.financed_amount = financed;
    result.value.paid_amount = result.value.total;
    result.value.remaining_amount = 0;
    result.value.payment_status = 'paid';
    if (receipt) receipt.notes = 'Customer down payment';
    receipt = [
      ...(receipt ? [receipt] : []),
      ...(financed > 0
        ? [
            {
              id: uuidv4(),
              invoice_id: result.value.id,
              customer_id: result.value.customer_id || '',
              amount: financed,
              mode: 'Bank transfer',
              payment_date: result.value.issue_date,
              notes: 'Bajaj Finance instant settlement',
              created_at: new Date(),
            },
          ]
        : []),
    ];
  }
  let installment: { plan: any; payments: any[] } | undefined;
  if (result.value.sale_type === 'installment') {
    const count = Number(req.body.installment_count),
      start = String(req.body.installment_start_date || '');
    const day = Number(req.body.installment_day ?? new Date(start + 'T00:00:00Z').getUTCDate());
    const status = String(req.body.installment_status || 'Ongoing');
    if (!Number.isInteger(day) || day < 1 || day > 31 || !['Ongoing', 'Defaulted'].includes(status))
      return res
        .status(400)
        .json({ error: 'Choose a payment day between 1 and 31 and an Ongoing or Defaulted status' });
    const balance = result.value.remaining_amount;
    const date = new Date(start + 'T00:00:00Z');
    if (
      !Number.isInteger(count) ||
      count < 1 ||
      count > 120 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(start) ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== start ||
      balance <= 0
    )
      return res
        .status(400)
        .json({ error: 'Choose 1-120 monthly installments, a valid first payment date and a positive balance' });
    const method = collectionMethod(req.body.installment_collection_method),
      autopay = method === 'Razorpay AutoPay';
    // Razorpay AutoPay charges the same whole-rupee amount each month; the remainder goes on the first
    // installment as a one-time add-on, which Razorpay accepts only from ₹1.
    let monthly = Math.floor((balance * 100 + 0.000001) / count) / 100;
    if (autopay && count > 1) {
      monthly = Math.floor(balance / count + 0.000001);
      const rest = balance - monthly * count;
      if (rest > 0.000001 && rest < 1) monthly -= 1;
    }
    if (monthly < (autopay ? 1 : 0.01))
      return res
        .status(400)
        .json({
          error: autopay
            ? 'Razorpay needs at least ₹1 per installment. Reduce the installment count.'
            : 'Reduce the installment count for this balance',
        });
    // A bill set up on Razorpay first brings the plan id its subscription was made for.
    const reserved = String(req.body.installment_plan_id || '');
    const planId =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reserved) && !(await getDocById('emis', reserved))
        ? reserved
        : uuidv4();
    result.value.installment_plan_id = planId;
    const customer: any = await getDocById('customers', result.value.customer_id!);
    const fee = Number(fileCharge.toFixed(2));
    const plan = {
      id: planId,
      collection_method: method,
      created_by: actor(req).by,
      history: [
        historyEntry(req, 'created', {
          amount: balance,
          note: `${count} installments from invoice ${result.value.number}`,
        }),
      ],
      invoice_id: result.value.id,
      invoice_number: result.value.number,
      customer_id: result.value.customer_id,
      customer_name: result.value.customer_name,
      city: customer?.city || customer?.address || '',
      product_name: String(
        req.body.installment_product_name || req.body.lines.map((line: any) => line.description).join(', '),
      ).trim(),
      product_price: Number((result.value.total - fee).toFixed(2)),
      total: result.value.total,
      file_charge: fee,
      down_payment: paid,
      amount: balance,
      emi_amount: monthly,
      total_emis: count,
      emi_date: day,
      emi_start_date: start,
      subscription_id: '',
      plan_id: '',
      notes: shortText(req.body.installment_notes, 500),
      subscription_status: status,
      created_at: new Date(),
      updated_at: new Date(),
    };
    const payments = Array.from({ length: count }, (_, index) => {
      const due = installmentDueDate(date, day, index);
      return {
        id: uuidv4(),
        emi_id: planId,
        invoice_id: result.value.id,
        payment_number: index + 1,
        amount: index === (autopay ? 0 : count - 1) ? Number((balance - monthly * (count - 1)).toFixed(2)) : monthly,
        payment_date: due.toISOString().slice(0, 10),
        status: 'Remaining',
        mode: '',
        reference_id: '',
        received_at: null,
        created_at: new Date(),
        updated_at: new Date(),
      };
    });
    installment = { plan, payments };
  }
  if (check) return res.json({ invoice: result.value, plan: installment?.plan || null, payments: installment?.payments || [] });
  if (preview) return renderDocument('invoices', result.value.id, res, req, result.value, installment);
  const error = await saveInvoice(result.value, undefined, false, receipt, installment);
  if (error) return res.status(400).json({ error });
  res.status(201).json(result.value);
}
router.post('/invoices', (req, res) => createInvoice(req, res));
router.post('/invoices/preview', (req, res) => createInvoice(req, res, true));
router.post('/invoices/check', (req, res) => createInvoice(req, res, false, true));
router.post('/estimates/preview', async (req, res) => {
  const result = validateDocument(req.body, 'estimate');
  if (result.error) return res.status(400).json({ error: result.error });
  const issue = await prepareDocument(result.value, 'estimates', String(req.body.id || ''));
  if (issue) return res.status(400).json({ error: issue });
  return renderDocument('estimates', result.value!.id, res, req, result.value);
});

async function khataImportPreview(rows: KhataRow[]) {
  const [customers, invoices, payments, entries] = await Promise.all(
    ['customers', 'invoices', 'invoice_payments', 'khata_entries'].map((name) => getAllDocs<any>(name)),
  );
  const known = new Map(entries.filter((e) => e.source_key).map((e) => [e.source_key, e]));
  const preview: any[] = rows.map((row) => {
    const error = validateKhataRow(row);
    if (error) return { ...row, status: 'invalid', error, matches: [] };
    const matches = customers.filter((c) => normalizeKhataText(c.name) === normalizeKhataText(row.name));
    const duplicate = known.get(khataKey(row));
    const ids = matches.map((c) => c.id);
    const possible =
      row.debit > 0
        ? invoices.some(
            (b) =>
              ids.includes(b.customer_id) &&
              !b.deleted_at &&
              String(b.issue_date || b.created_at || '').slice(0, 10) === row.date &&
              paise(b.total) === paise(row.debit),
          )
        : payments.some(
            (p) =>
              ids.includes(p.customer_id) &&
              String(p.payment_date || '').slice(0, 10) === row.date &&
              paise(p.amount) === paise(row.credit),
          );
    return {
      ...row,
      status: duplicate ? 'duplicate' : possible ? 'possible' : 'new',
      matches: matches.map((c) => ({ id: c.id, name: c.name, mobile: c.mobile })),
      existing_customer_id: duplicate?.customer_id,
      emi: /\bemi\b/i.test(row.name),
    };
  });
  return { preview, customers };
}
router.post('/invoices/khata-import/preview', async (req: Request, res: Response) => {
  if ((req as any).staff && !['owner', 'manager'].includes((req as any).staff.role))
    return res.status(403).json({ error: 'Only the owner or manager can import khata.' });
  if (!Array.isArray(req.body.rows) || !req.body.rows.length || req.body.rows.length > 150)
    return res.status(400).json({ error: 'Preview between 1 and 150 transactions at a time.' });
  const { preview, customers } = await khataImportPreview(req.body.rows);
  res.json({ rows: preview, customers });
});
router.post('/invoices/khata-import/commit', async (req: Request, res: Response) => {
  if ((req as any).staff && !['owner', 'manager'].includes((req as any).staff.role))
    return res.status(403).json({ error: 'Only the owner or manager can import khata.' });
  const rows = req.body.rows as (KhataRow & { confirm_possible?: boolean })[];
  if (!Array.isArray(rows) || !rows.length || rows.length > 150)
    return res.status(400).json({ error: 'Import between 1 and 150 selected transactions at a time.' });
  const { preview, customers } = await khataImportPreview(rows);
  const batch = getBatch(),
    seen = new Set<string>();
  let imported = 0,
    skipped = 0;
  const created: any[] = [];
  for (const [index, row] of rows.entries()) {
    const item = preview[index],
      key = khataKey(row);
    if (item.status === 'duplicate' || seen.has(key)) {
      skipped++;
      continue;
    }
    seen.add(key);
    if (item.status === 'invalid') return res.status(400).json({ error: `Row ${row.source_row}: ${item.error}` });
    if (item.status === 'possible' && !row.confirm_possible)
      return res.status(409).json({ error: `Row ${row.source_row} may already exist. Review it before importing.` });
    let customer = [...customers, ...created].find((c) => c.id === row.customer_id);
    if (!customer && row.create_customer) {
      const matches = [...customers, ...created].filter(
        (c) => normalizeKhataText(c.name) === normalizeKhataText(row.name),
      );
      if (matches.length > 1) return res.status(409).json({ error: `Choose the correct customer for ${row.name}.` });
      customer = matches[0];
      if (!customer) {
        customer = { id: uuidv4(), name: row.name.trim(), mobile: '', address: '', city: '', created_at: new Date() };
        created.push(customer);
        batch.set(collections.customers().doc(customer.id), customer);
      }
    }
    if (!customer) return res.status(400).json({ error: `Choose a customer for row ${row.source_row}.` });
    const id = uuidv4();
    batch.set(collections.khataEntries().doc(id), {
      id,
      customer_id: customer.id,
      direction: row.debit > 0 ? 'debit' : 'credit',
      amount: row.debit || row.credit,
      date: row.date,
      details: row.details,
      source: 'khatabook',
      source_name: row.name,
      source_key: key,
      source_file: String(req.body.file_name || '').slice(0, 200),
      source_row: row.source_row,
      created_at: new Date(),
    });
    imported++;
  }
  await batch.commit();
  res.status(201).json({ imported, skipped, customers_created: created.length });
});

router.post('/invoices/customer/:id/payment', async (req: Request, res: Response) => {
  const { amount: raw, payment_date, mode, notes, request_id, allocations: expected, order = 'oldest' } = req.body;
  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.00001)
    return res.status(400).json({ error: 'Enter a payment greater than zero with at most two decimal places.' });
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(String(request_id || '')))
    return res.status(400).json({ error: 'A valid payment request ID is required.' });
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(String(payment_date)) ||
    !Number.isFinite(Date.parse(payment_date)) ||
    new Date(payment_date).toISOString().slice(0, 10) !== payment_date ||
    !['Cash', 'UPI', 'Card', 'Bank transfer', 'Mandate'].includes(mode) ||
    !['oldest', 'due'].includes(order)
  )
    return res.status(400).json({ error: 'Choose a valid payment date, mode and allocation order.' });
  const customer: any = await getDocById('customers', String(req.params.id));
  if (!customer) return res.status(404).json({ error: 'Customer not found.' });
  const previous: any = await getDocById('invoice_payments', request_id);
  const fingerprint = JSON.stringify({
    customer_id: customer.id,
    amount,
    payment_date,
    mode,
    notes: String(notes || ''),
    order,
    allocations: expected,
  });
  if (previous) {
    if (previous.account_fingerprint !== fingerprint)
      return res.status(409).json({ error: 'This payment request was already used for different details.' });
    return res.json(previous.account_result);
  }
  // Only this customer's records are needed; on Firebase this reads a fraction of the shop.
  const [original, entries] = await Promise.all(
    [collections.invoices(), collections.khataEntries()].map(async (ref) =>
      (await ref.where('customer_id', '==', customer.id).get()).docs.map(
        (doc) => ({ id: doc.id, ...doc.data() }) as any,
      ),
    ),
  );
  const account = creditAccounts([customer], original, [], entries)[0],
    invoices = account.invoices;
  const balance = paise(account.balance);
  if (paise(amount) > balance)
    return res.status(400).json({ error: 'Payment exceeds the current khata balance. Refresh the account.' });
  const allocations = allocateCreditPayment(invoices, amount, order);
  if (allocations.length > 150)
    return res
      .status(400)
      .json({
        error: 'This payment spans too many bills. Receive it in smaller amounts (up to 150 bills per payment).',
      });
  if (!Array.isArray(expected) || JSON.stringify(expected) !== JSON.stringify(allocations))
    return res
      .status(409)
      .json({ error: 'Bill balances changed. Close and reopen Receive payment to review a fresh allocation.' });
  const result = {
    id: request_id,
    customer_id: customer.id,
    amount,
    allocations,
    balance_after: (balance - paise(amount)) / 100,
    payment_date,
    mode,
  };
  const batch = getBatch();
  for (const [index, allocation] of allocations.entries()) {
    const invoice = invoices.find((b: any) => b.id === allocation.invoice_id)!;
    const saved = original.find((b) => b.id === invoice.id);
    const paid = saved ? (paise(saved.paid_amount || 0) + paise(allocation.amount)) / 100 : 0;
    const id = index === 0 ? request_id : uuidv4();
    if (saved) {
      const remaining = (paise(saved.remaining_amount) - paise(allocation.amount)) / 100;
      batch.set(collections.invoices().doc(saved.id), {
        ...saved,
        paid_amount: paid,
        remaining_amount: remaining,
        payment_status: remaining === 0 ? 'paid' : 'partial',
        updated_at: new Date(),
      });
    } else {
      const entryId = uuidv4();
      batch.set(collections.khataEntries().doc(entryId), {
        id: entryId,
        customer_id: customer.id,
        direction: 'credit',
        amount: allocation.amount,
        date: payment_date,
        details: String(notes || ''),
        source: 'account_payment',
        payment_group_id: request_id,
        created_at: new Date(),
      });
    }
    batch.set(collections.invoicePayments().doc(id), {
      id,
      invoice_id: invoice.id,
      customer_id: customer.id,
      amount: allocation.amount,
      payment_date,
      mode,
      notes: String(notes || ''),
      payment_group_id: request_id,
      created_at: new Date(),
      ...(index === 0 ? { account_fingerprint: fingerprint, account_result: result } : {}),
    });
  }
  await batch.commit();
  res.status(201).json(result);
});

router.get('/invoices/:id/payments', async (req: Request, res: Response) => {
  const payments: any[] = await getAllDocs('invoice_payments');
  res.json(payments.filter((payment) => payment.invoice_id === String(req.params.id)));
});

router.post('/invoices/:id/payments', async (req: Request, res: Response) => {
  const invoice: any = await getDocById('invoices', String(req.params.id));
  if (!invoice || invoice.deleted_at) return res.status(404).json({ error: 'Invoice not found' });
  if (invoice.emi_id || invoice.installment_plan_id || invoice.returned_at)
    return res
      .status(409)
      .json({ error: 'Manage installment payments from Installment payments; returned bills cannot receive payments' });
  const amount = Number(number(req.body.amount).toFixed(2));
  if (amount <= 0) return res.status(400).json({ error: 'Payment amount must be greater than zero' });
  const remaining = Math.max(0, number(invoice.remaining_amount, number(invoice.total)));
  if (amount > remaining)
    return res.status(400).json({ error: `Payment cannot exceed the remaining balance of ${remaining.toFixed(2)}` });
  if (creditBill(invoice) && invoice.customer_id) {
    const forCustomer = async (ref: any) =>
      (await ref.where('customer_id', '==', invoice.customer_id).get()).docs.map((doc: any) => ({
        id: doc.id,
        ...doc.data(),
      }));
    const entries: any[] = await forCustomer(collections.khataEntries());
    if (entries.length) {
      const account = creditAccounts(
        [{ id: invoice.customer_id }],
        await forCustomer(collections.invoices()),
        [],
        entries,
      )[0];
      const available = account.invoices.find((b: any) => b.id === invoice.id)?.remaining_amount || 0;
      if (amount > available)
        return res
          .status(400)
          .json({
            error: `Ledger credits already cover part of this bill. Its available balance is ${available.toFixed(2)}. Use Receive account payment on Khata to review the whole account.`,
          });
    }
  }
  const paidAmount = Number((number(invoice.paid_amount) + amount).toFixed(2));
  const remainingAmount = Number((number(invoice.total) - number(invoice.returned_total) - paidAmount).toFixed(2));
  const payment = {
    id: uuidv4(),
    invoice_id: invoice.id,
    customer_id: invoice.customer_id || '',
    amount,
    payment_date: String(req.body.payment_date || new Date().toISOString().slice(0, 10)),
    mode: String(req.body.mode || 'Cash'),
    notes: String(req.body.notes || ''),
    created_at: new Date(),
  };
  const batch = getBatch();
  batch.set(collections.invoices().doc(invoice.id), {
    ...invoice,
    paid_amount: paidAmount,
    remaining_amount: remainingAmount,
    payment_status: remainingAmount === 0 ? 'paid' : 'partial',
    updated_at: new Date(),
  });
  batch.set(collections.invoicePayments().doc(payment.id), payment);
  await batch.commit();
  res.status(201).json({ payment, paid_amount: paidAmount, remaining_amount: remainingAmount });
});

async function renderDocument(
  collection: string,
  id: string,
  res: Response,
  req: Request,
  draft?: any,
  previewInstallment?: { plan: any; payments: any[] },
) {
  const doc: any = draft || (await getDocById(collection, id));
  if (!doc || (doc.deleted_at && collection !== 'invoices')) return res.status(404).send('Document not found');
  const customer: any = doc.customer_id ? await getDocById('customers', doc.customer_id) : null;
  const settings: any = { ...defaultBusiness, ...(await getDocById<any>('shop_settings', 'business')) };
  const english = req.query.language === 'en';
  const label = (en: string, gu: string) => (english ? en : gu);
  // With a UPI ID in settings, the QR carries the amount due so customers pay the exact balance.
  const upiAmount =
    collection === 'invoices'
      ? Math.max(0, number(doc.remaining_amount))
      : collection === 'estimates'
        ? Math.max(0, number(doc.total))
        : 0;
  const upiQr =
    validUpiId(settings.upi_id) && upiAmount > 0
      ? await QRCode.toDataURL(
          upiLink(settings.upi_id, settings.upi_name || settings.name, upiAmount, String(doc.number || '')),
          { margin: 1, width: 240, errorCorrectionLevel: 'M' },
        ).catch(() => '')
      : '';
  const paper = req.query.paper === 'A4' ? 'A4' : 'A5';
  let installmentSummary = '';
  let installmentFileCharge = 0;
  const planId = collection === 'invoices' && (doc.installment_plan_id || doc.emi_id);
  if (planId) {
    const plan: any = previewInstallment?.plan || (await getDocById('emis', planId));
    if (plan) {
      installmentFileCharge = number(plan.file_charge);
      const schedule = previewInstallment
        ? { docs: previewInstallment.payments.map((payment) => ({ data: () => payment })) }
        : await collections.payments().where('emi_id', '==', planId).get();
      const payments = schedule.docs
        .map((item) => item.data())
        .sort((a: any, b: any) => number(a.payment_number) - number(b.payment_number));
      const dated = payments
        .map((payment: any) => toJsDate(payment.payment_date))
        .filter((date) => Number.isFinite(date.getTime()))
        .sort((a, b) => a.getTime() - b.getTime());
      const dateText = (value: any) => {
        const date = toJsDate(value);
        return Number.isFinite(date.getTime()) ? date.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata' }) : '';
      };
      const fields: string[] = [];
      const field = (title: string, value: string) => {
        if (value)
          fields.push(
            `<div class="installment-field"><span>${escapeHtml(title)}</span><strong>${escapeHtml(value)}</strong></div>`,
          );
      };
      const rupees = (value: any) => `₹${number(value).toFixed(2)}`;
      if (number(plan.file_charge) > 0) field(label('File charge', 'ફાઇલ ચાર્જ'), rupees(plan.file_charge));
      if (number(plan.down_payment) > 0) field(label('Down payment', 'ડાઉન પેમેન્ટ'), rupees(plan.down_payment));
      field(
        label('Financed amount', 'હપ્તાની કુલ રકમ'),
        rupees(plan.amount ?? payments.reduce((sum: number, p: any) => sum + number(p.amount), 0)),
      );
      field(label('Number of EMIs', 'હપ્તાની સંખ્યા'), String(payments.length || number(plan.total_emis)));
      const regular = payments[0]?.amount ?? plan.emi_amount;
      field(label('Monthly EMI', 'માસિક હપ્તો'), rupees(regular));
      const last = payments[payments.length - 1];
      if (last && number(last.amount) !== number(regular)) field(label('Final EMI', 'છેલ્લો હપ્તો'), rupees(last.amount));
      const firstDate = dated[0] || plan.emi_start_date;
      field(label('EMI start date', 'હપ્તાની શરૂઆત તારીખ'), dateText(firstDate));
      field(label('EMI finish date', 'હપ્તાની અંતિમ તારીખ'), dateText(dated[dated.length - 1]));
      if (dateText(plan.emi_start_date) && dateText(plan.emi_start_date) !== dateText(firstDate))
        field(label('Plan start date', 'યોજનાની શરૂઆત તારીખ'), dateText(plan.emi_start_date));
      installmentSummary = `<section class="installment-summary"><h2>${label('Installment plan', 'હપ્તાની યોજના')}</h2><div class="installment-grid">${fields.join('')}</div></section>`;
    }
  }
  const printableLines = await Promise.all(
    (doc.original_lines || doc.lines || [])
      .filter(
        (line: any, index: number, lines: any[]) =>
          !(
            installmentFileCharge > 0 &&
            index === lines.length - 1 &&
            !line.product_id &&
            line.description === 'Installment file charge' &&
            number(line.quantity) === 1 &&
            number(line.rate) === installmentFileCharge &&
            number(line.gst_rate) === 0
          ),
      )
      .map(async (line: any) => {
        const p: any =
          line.product_id &&
          (line.unit === undefined ||
            line.product_number === undefined ||
            line.model_number === undefined ||
            line.serial_number === undefined ||
            line.warranty_months === undefined)
            ? await getDocById('products', line.product_id)
            : null;
        return {
          ...line,
          unit: line.unit ?? p?.unit ?? 'Nos',
          product_number: line.product_number ?? p?.sku ?? '',
          model_number: line.model_number ?? p?.model_number ?? '',
          serial_number: line.serial_number ?? p?.serial_number ?? '',
          warranty_months: line.warranty_months ?? p?.warranty_months ?? 0,
        };
      }),
  );
  const exclusiveGST = printableLines.reduce(
    (sum: number, line: any) => sum + (line.price_includes_gst === false ? number(line.tax_amount) : 0),
    0,
  );
  const showExtraGST = doc.show_gst_details !== false && exclusiveGST > 0;
  const showTax =
    number(doc.tax_total) > 0 &&
    (doc.show_gst_details === true ||
      (doc.show_gst_details !== false && (showExtraGST || ['igst', 'cgst_sgst'].includes(doc.gst_type))));
  const splitTax = doc.gst_type === 'cgst_sgst';
  const taxNames = splitTax ? ['CGST', 'SGST'] : [doc.gst_type === 'igst' ? 'IGST' : 'GST'];
  const taxPart = (line: any, index: number) => {
    const tax = number(line.tax_amount),
      first = Math.round(tax * 50) / 100;
    return splitTax ? (index === 0 ? first : tax - first) : tax;
  };
  const taxCells = (line: any) =>
    taxNames
      .map(
        (_name, index) =>
          '<td>' +
          (number(line.gst_rate) / (splitTax ? 2 : 1)).toFixed(2) +
          '</td><td>' +
          taxPart(line, index).toFixed(2) +
          '</td>',
      )
      .join('');
  const showItemDiscount = printableLines.some((line: any) => number(line.discount) > 0);
  const rows = printableLines.map((line: any, index: number) => {
    const details = [
      line.model_number &&
        !String(line.description).includes(`Model: ${line.model_number}`) &&
        `Model no.: ${line.model_number}`,
      line.serial_number &&
        !String(line.description).includes(`Serial: ${line.serial_number}`) &&
        `Serial no.: ${line.serial_number}`,
      number(line.warranty_months) > 0 && `Warranty: ${number(line.warranty_months)} months`,
    ].filter(Boolean);
    const main =
      details.length || line.details || (line.price_includes_gst === false && number(line.gst_rate) > 0)
        ? `<span class="product-name-detailed">${escapeHtml(line.description)}</span>`
        : escapeHtml(line.description);
    const taxDetails =
      doc.show_gst_details !== false && line.price_includes_gst === false && number(line.gst_rate) > 0
        ? `${line.hsn_code ? `<div class="doc-line-detail">HSN: ${escapeHtml(line.hsn_code)}</div>` : ''}<div class="doc-line-detail">GST ${number(line.gst_rate)}%: ${number(line.tax_amount).toFixed(2)}</div>`
        : '';
    const amount =
      doc.show_gst_details === false
        ? number(line.line_total) + number(line.bill_discount)
        : Math.max(0, number(line.quantity) * number(line.rate) - number(line.discount));
    return `<tr><td>${index + 1}</td><td>${main}${details.map((text) => `<div class="doc-line-detail">${escapeHtml(text)}</div>`).join('')}${line.details ? `<div class="doc-line-detail" style="white-space:pre-wrap">${escapeHtml(line.details)}</div>` : ''}${showTax ? '' : taxDetails}</td>${showTax ? `<td>${escapeHtml(line.hsn_code)}</td>` : ''}<td>${number(line.quantity)}${shortUnit(line.unit) ? ' ' + escapeHtml(shortUnit(line.unit)) : ''}</td><td>${number(line.rate).toFixed(2)}</td>${showItemDiscount ? `<td>${number(line.discount) > 0 ? number(line.discount).toFixed(2) : ''}</td>` : ''}${showTax ? `<td>${number(line.taxable_amount).toFixed(2)}</td>${taxCells(line)}<td>${number(line.line_total).toFixed(2)}</td>` : `<td>${amount.toFixed(2)}</td>`}</tr>`;
  });
  const summary: string[] = [];
  const originalSubtotal = (doc.original_lines || doc.lines || []).reduce(
    (sum: number, line: any) =>
      sum +
      (doc.show_gst_details === false
        ? number(line.line_total) + number(line.bill_discount)
        : Math.max(0, number(line.quantity) * number(line.rate) - number(line.discount))),
    0,
  );
  if (number(doc.discount) > 0 || showExtraGST) summary.push(`Subtotal: ${originalSubtotal.toFixed(2)}`);
  if (number(doc.discount) > 0) summary.push(`Bill discount: ${number(doc.discount).toFixed(2)}`);
  if (showTax) {
    summary.push('Taxable Amount: ' + number(doc.taxable_total).toFixed(2));
    taxNames.forEach((name, index) =>
      summary.push(
        name +
          ': ' +
          (doc.original_lines || doc.lines || [])
            .reduce((sum: number, line: any) => sum + taxPart(line, index), 0)
            .toFixed(2),
      ),
    );
    summary.push('Total Tax: ' + number(doc.tax_total).toFixed(2));
  }
  if (collection === 'invoices') {
    if (doc.sale_type === 'bajaj') {
      summary.push('Down Payment: ' + number(doc.down_payment, doc.paid_amount).toFixed(2));
      summary.push(
        'Bajaj Finance: ' +
          number(doc.financed_amount, number(doc.total) - number(doc.down_payment, doc.paid_amount)).toFixed(2),
      );
    }
    if (doc.sale_type !== 'bajaj' && number(doc.paid_amount) > 0)
      summary.push(`${label('Paid', 'ચૂકવેલી રકમ')}: ${number(doc.paid_amount).toFixed(2)}`);
    if (number(doc.returned_total) > 0) summary.push(`Return credit: ${number(doc.returned_total).toFixed(2)}`);
    if (number(doc.remaining_amount, doc.total) > 0)
      summary.push(`${label('Balance', 'બાકી રકમ')}: ${number(doc.remaining_amount, doc.total).toFixed(2)}`);
  }
  const notes: string[] = [];
  const due = collection === 'estimates' ? doc.valid_until : doc.due_date;
  if (due)
    notes.push(
      `${collection === 'estimates' ? label('Valid until', 'માન્યતા તારીખ') : label('Payment due', 'ચુકવણીની તારીખ')}: ${escapeHtml(due)}`,
    );
  if (doc.sale_type === 'bajaj')
    notes.push(`Bajaj Finance${doc.finance_reference ? `: ${escapeHtml(doc.finance_reference)}` : ''}`);
  if (doc.terms?.trim()) notes.push(escapeHtml(doc.terms));
  if (doc.notes?.trim()) notes.push(escapeHtml(doc.notes));

  const quotation = /quotation/i.test(doc.title || '');
  const numberLabel =
    collection === 'estimates'
      ? quotation
        ? label('Quotation no.', 'ભાવપત્રક નં.')
        : label('Estimate no.', 'અંદાજ નં.')
      : label('Invoice no.', 'બિલ નં.');
  const values: Record<string, string> = {
    DISCOUNT_TABLE_CLASS: showTax ? 'gst-table' : showItemDiscount ? 'has-discount' : '',
    TABLE_HEADER: showTax
      ? '<tr>' +
        [
          'Sr. No.',
          'Name of Product / Service',
          'HSN / SAC',
          'Qty',
          'Rate',
          ...(showItemDiscount ? ['Discount'] : []),
          'Taxable Value',
        ]
          .map((title) => '<th rowspan="2">' + title + '</th>')
          .join('') +
        taxNames.map((name) => '<th colspan="2">' + name + '</th>').join('') +
        '<th rowspan="2">Total</th></tr><tr>' +
        taxNames.map(() => '<th>%</th><th>Amount</th>').join('') +
        '</tr>'
      : '<tr><th>' +
        label('No.', 'ક્રમ') +
        '</th><th>' +
        label('Description', 'વિગત') +
        '</th><th>' +
        label('Qty', 'નંગ') +
        '</th><th>' +
        label('Rate', 'ભાવ') +
        '</th>' +
        (showItemDiscount
          ? '<th>' + label('Discount', '\u0aa1\u0abf\u0ab8\u0acd\u0a95\u0abe\u0a89\u0aa8\u0acd\u0a9f') + '</th>'
          : '') +
        '<th>' +
        label('Amount', 'રકમ') +
        '</th></tr>',
    TABLE_TOTAL: showTax
      ? '<tfoot><tr><td colspan="' +
        (showItemDiscount ? 6 : 5) +
        '">Total</td><td>' +
        printableLines.reduce((sum: number, line: any) => sum + number(line.taxable_amount), 0).toFixed(2) +
        '</td>' +
        taxNames
          .map(
            (_name, index) =>
              '<td></td><td>' +
              printableLines.reduce((sum: number, line: any) => sum + taxPart(line, index), 0).toFixed(2) +
              '</td>',
          )
          .join('') +
        '<td>' +
        printableLines.reduce((sum: number, line: any) => sum + number(line.line_total), 0).toFixed(2) +
        '</td></tr></tfoot>'
      : '',
    DISCOUNT_HEADER: showItemDiscount ? `<th>${label('Discount', 'ડિસ્કાઉન્ટ')}</th>` : '',
    COLOR_CLASS: req.query.color === 'bw' ? 'monochrome' : '',
    LANGUAGE: english ? 'en' : 'gu',
    PAPER: paper,
    WIDTH: paper === 'A4' ? '197.5' : '135.5',
    HEIGHT: paper === 'A4' ? '284' : '197',
    SHOP_NAME: escapeHtml(english ? settings.name : settings.name_gu || settings.name),
    SHOP_ADDRESS: escapeHtml(english ? settings.address_en || defaultBusiness.address_en : settings.address),
    SHOP_PHONE: escapeHtml(settings.phone),
    GSTIN: escapeHtml(settings.gstin),
    GSTIN_LINE: settings.gstin ? `<br><strong>GSTIN: ${escapeHtml(settings.gstin)}</strong>` : '',
    SHOP_TAGLINE: label(
      'Electronics &amp; Electric Items Sales &amp; Service',
      'ઇલેક્ટ્રોનિક્સ અને ઇલેક્ટ્રિક વસ્તુઓનું વેચાણ અને સર્વિસ',
    ),
    DOCUMENT_TITLE:
      collection === 'estimates'
        ? quotation
          ? label('QUOTATION', 'ભાવપત્રક')
          : label('ESTIMATE', 'અંદાજ')
        : doc.deleted_at
          ? 'DELETED INVOICE (ARCHIVE)'
          : doc.returned_at
            ? label('RETURNED INVOICE', 'પરત કરેલ બિલ')
            : label('INVOICE', 'બિલ'),
    NUMBER_LABEL: numberLabel,
    DATE_LABEL: label('Date', 'તારીખ'),
    NAME_LABEL: label('Customer', 'નામ'),
    MOBILE_LABEL: label('Mobile', 'મો.નં.'),
    ADDRESS_LABEL: label('Address', 'સરનામું'),
    BANK_TITLE: label('Bank details', 'બેંક વિગતો'),
    BANK_NAME: escapeHtml(settings.bank_name),
    BANK_BRANCH: escapeHtml(settings.bank_branch),
    BANK_ACCOUNT: escapeHtml(settings.bank_account),
    BANK_IFSC: escapeHtml(settings.bank_ifsc),
    BRANCH_LABEL: label('Branch', 'શાખા'),
    ACCOUNT_LABEL: label('Account no.', 'ખાતા નં.'),
    IFSC_LABEL: 'IFSC',
    QR_LABEL: upiQr ? `${label('Scan to pay', 'સ્કેન કરી ચૂકવો')} &#8377;${upiAmount.toFixed(2)}` : 'Payment QR',
    PAYMENT_QR: upiQr
      ? `<img src="${upiQr}" alt="UPI payment QR code">`
      : /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(settings.payment_qr || '')
        ? `<img src="${escapeHtml(settings.payment_qr)}" alt="Payment QR code">`
        : '<span>Payment QR code</span>',
    SR_LABEL: label('No.', 'ક્રમ'),
    DESCRIPTION_LABEL: label('Description', 'વિગત'),
    QTY_LABEL: label('Qty', 'નંગ'),
    RATE_LABEL: label('Rate', 'ભાવ'),
    AMOUNT_LABEL: label('Amount', 'રકમ'),
    TOTAL_LABEL: 'Total',
    PAGE_LABEL: label('Page', 'પાનું'),
    CONTINUED_LABEL: label('Continued on next page', 'આગળના પાના પર ચાલુ'),
    INVOICE_NUMBER: escapeHtml(doc.number),
    INVOICE_DATE: escapeHtml(doc.issue_date || doc.invoice_date),
    CUSTOMER_NAME: escapeHtml(doc.customer_name || customer?.name || label('Walk-in customer', 'રોકડ ગ્રાહક')),
    CUSTOMER_MOBILE: escapeHtml(doc.customer_mobile || customer?.mobile),
    CUSTOMER_ADDRESS:
      escapeHtml(
        doc.customer_address || [customer?.address, customer?.city, customer?.pin_code].filter(Boolean).join(', '),
      ) +
      (doc.customer_gstin || customer?.gstin ? `<br>GSTIN: ${escapeHtml(doc.customer_gstin || customer?.gstin)}` : ''),
    TOTAL_AMOUNT: number(doc.total).toFixed(2),
    TABLE_ROWS: rows.join(''),
    CUSTOMER_MOBILE_LINE:
      doc.customer_mobile || customer?.mobile
        ? `<strong class="customer-mobile">${label('Mobile', 'મો.નં.')}: ${escapeHtml(doc.customer_mobile || customer?.mobile)}</strong>`
        : '',
    CUSTOMER_ADDRESS_LINE:
      doc.customer_address ||
      customer?.address ||
      customer?.city ||
      customer?.pin_code ||
      doc.customer_gstin ||
      customer?.gstin
        ? `<strong class="customer-address">${label('Address', 'સરનામું')}: ${escapeHtml(doc.customer_address || [customer?.address, customer?.city, customer?.pin_code].filter(Boolean).join(', '))}${doc.customer_gstin || customer?.gstin ? `<br>GSTIN: ${escapeHtml(doc.customer_gstin || customer?.gstin)}` : ''}</strong>`
        : '',
    SUMMARY: summary.length ? summary.join('<br>') + '<br>' : '',
    INSTALLMENT_SUMMARY: installmentSummary,
    DOCUMENT_NOTES: notes.join('<br>'),
  };
  const template = readFileSync(path.join(appRoot, 'backend/templates/chotu-bill.html'), 'utf8');
  res.type('html').send(template.replace(/\{\{([A-Z_]+)\}\}/g, (_match, key) => values[key] || ''));
}
router.post('/invoices/one-time-print', async (req, res) => {
  const result = validateDocument({ ...req.body, sale_type: 'cash' }, 'invoice');
  if (result.error) return res.status(400).json({ error: result.error });
  const draft: any = result.value;
  if (!draft.customer_id) return res.status(400).json({ error: 'Select or add a customer for this one-time invoice.' });
  const customer: any = await getDocById('customers', draft.customer_id);
  if (!customer || customer.deleted_at) return res.status(400).json({ error: 'Select an active customer.' });
  for (const line of draft.lines)
    if (line.product_id) {
      const product: any = await getDocById('products', line.product_id);
      line.model_number ??= product?.model_number || '';
      line.serial_number ??= product?.serial_number || '';
      line.warranty_months ??= number(product?.warranty_months);
    }
  draft.paid_amount = draft.total;
  draft.remaining_amount = 0;
  // Render only: never write an invoice, payment, stock movement or number counter.
  await renderDocument('invoices', draft.id, res, req, draft);
});
router.get('/invoices/:id/print', async (req, res) => {
  await renderDocument('invoices', String(req.params.id), res, req);
});
router.get('/estimates/:id/print', async (req, res) => {
  await renderDocument('estimates', String(req.params.id), res, req);
});

router.get('/estimates', async (_req: Request, res: Response) => {
  res.json((await getAllDocs<any>('estimates')).filter((doc) => !doc.deleted_at));
});

router.post('/estimates', async (req: Request, res: Response) => {
  const result = validateDocument(req.body, 'estimate');
  if ('error' in result) return res.status(400).json(result);
  if (!String(req.body.number || '').trim()) result.value.number = await nextDocumentNumber('estimates');
  const issue = await prepareDocument(result.value, 'estimates');
  if (issue) return res.status(400).json({ error: issue });
  await addDoc('estimates', result.value);
  res.status(201).json(result.value);
});

router.post('/estimates/:id/convert', async (req: Request, res: Response) => {
  const estimate: any = await getDocById('estimates', String(req.params.id));
  if (!estimate || estimate.deleted_at) return res.status(404).json({ error: 'Estimate not found' });
  if (estimate.status === 'converted') return res.status(409).json({ error: 'Estimate already converted' });

  const invoice = {
    ...estimate,
    lines: normalizeLines(estimate.lines),
    ...totals(normalizeLines(estimate.lines), number(estimate.discount)),
    id: uuidv4(),
    sale_type: estimate.customer_id ? 'credit' : 'cash',
    payment_status: 'pending',
    number: String(req.body.number || (await nextDocumentNumber('invoices'))),
    status: 'issued',
    paid_amount: 0,
    remaining_amount: totals(normalizeLines(estimate.lines), number(estimate.discount)).total,
    source_estimate_id: estimate.id,
    created_at: new Date(),
    updated_at: new Date(),
  };
  const issue = await prepareDocument(invoice, 'invoices');
  if (issue) return res.status(400).json({ error: issue });
  const error = await saveInvoice(invoice);
  if (error) return res.status(400).json({ error });
  await updateDoc('estimates', estimate.id, { status: 'converted', invoice_id: invoice.id, updated_at: new Date() });
  res.status(201).json(invoice);
});

// Serial units of one product, for the invoice serial picker and stock lists.
router.get('/products/serials', async (req: Request, res: Response) => {
  const productId = String(req.query.product_id || '');
  const status = String(req.query.status || '');
  const units = (await getAllDocs<any>('serial_units')).filter(
    (u) => (!productId || u.product_id === productId) && (!status || u.status === status),
  );
  res.json(
    units.sort(
      (a, b) =>
        String(a.received_date).localeCompare(String(b.received_date)) ||
        String(a.serial).localeCompare(String(b.serial)),
    ),
  );
});
router.get('/products', async (_req: Request, res: Response) => {
  res.json((await getAllDocs<any>('products')).filter((doc) => !doc.deleted_at));
});

router.post('/products', async (req: Request, res: Response) => {
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Product name is required' });
  const product = {
    id: uuidv4(),
    name,
    reorder_level: Math.max(0, number(req.body.reorder_level, 5)),
    warranty_months: Math.max(0, number(req.body.warranty_months)),
    model_number: String(req.body.model_number || ''),
    serial_number: String(req.body.serial_number || ''),
    hsn_code: String(req.body.hsn_code || ''),
    description: String(req.body.description || ''),
    sku: String(req.body.sku || '').trim(),
    category: String(req.body.category || '').trim(),
    brand: String(req.body.brand || '').trim(),
    unit: String(req.body.unit || 'Nos').trim(),
    price: Math.max(0, number(req.body.price)),
    cost_price: Math.max(0, number(req.body.cost_price)),
    gst_rate: Math.min(100, Math.max(0, number(req.body.gst_rate))),
    price_includes_gst: req.body.price_includes_gst !== false,
    stock: Math.max(0, number(req.body.stock)),
    created_at: new Date(),
    updated_at: new Date(),
  };
  await addDoc('products', product);
  res.status(201).json(product);
});

router.put('/products/:id', async (req: Request, res: Response) => {
  const existing: any = await getDocById('products', String(req.params.id));
  if (!existing || existing.deleted_at) return res.status(404).json({ error: 'Product not found' });
  const name = String(req.body.name ?? existing.name).trim();
  if (!name) return res.status(400).json({ error: 'Product name is required' });
  const update = {
    reorder_level: Math.max(0, number(req.body.reorder_level ?? existing.reorder_level, 5)),
    warranty_months: Math.max(0, number(req.body.warranty_months ?? existing.warranty_months)),
    model_number: String(req.body.model_number ?? existing.model_number ?? ''),
    serial_number: String(req.body.serial_number ?? existing.serial_number ?? ''),
    hsn_code: String(req.body.hsn_code ?? existing.hsn_code ?? ''),
    description: String(req.body.description ?? existing.description ?? ''),
    name,
    sku: String(req.body.sku ?? existing.sku ?? '').trim(),
    category: String(req.body.category ?? existing.category ?? '').trim(),
    brand: String(req.body.brand ?? existing.brand ?? '').trim(),
    unit: String(req.body.unit ?? existing.unit ?? 'Nos').trim(),
    price: Math.max(0, number(req.body.price ?? existing.price)),
    cost_price: Math.max(0, number(req.body.cost_price ?? existing.cost_price)),
    price_includes_gst: req.body.price_includes_gst ?? existing.price_includes_gst ?? true,
    gst_rate: Math.min(100, Math.max(0, number(req.body.gst_rate ?? existing.gst_rate))),
    stock: Math.max(0, number(req.body.stock ?? existing.stock)),
    updated_at: new Date(),
  };
  await updateDoc('products', String(req.params.id), update);
  res.json({ ...existing, ...update, id: String(req.params.id) });
});

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"' && text[i + 1] === '"' && quoted) {
      field += '"';
      i += 1;
    } else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) {
      row.push(field.trim());
      field = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

export async function importItemsCsv() {
  const source = existsSync(path.join(appRoot, 'items.csv'))
    ? path.join(appRoot, 'items.csv')
    : path.join(appRoot, 'legacy', 'Electricals Billing', 'items.csv');
  if (!existsSync(source)) throw new Error('items.csv was not found');
  const rows = csvRows(readFileSync(source, 'utf8'));
  const [header, ...data] = rows;
  const column = (name: string) => header.findIndex((field) => field.replace(/^\uFEFF/, '').trim() === name);
  const value = (row: string[], name: string) => {
    const index = column(name);
    return index >= 0 ? row[index] || '' : '';
  };
  const existing: any[] = await getAllDocs('products');
  const knownSkus = new Set(
    existing
      .map((product) =>
        String(product.sku || '')
          .trim()
          .toLowerCase(),
      )
      .filter(Boolean),
  );
  let imported = 0;
  let skipped = 0;
  for (const row of data) {
    const name = value(row, 'Item Name').trim();
    const sku = value(row, 'Item Code').trim();
    if (!name || (sku && knownSkus.has(sku.toLowerCase()))) {
      skipped += 1;
      continue;
    }
    const product = {
      id: uuidv4(),
      name,
      sku,
      category: value(row, 'Item Group').trim(),
      brand: value(row, 'Brand').trim(),
      unit: value(row, 'Default Unit of Measure').trim() || 'Nos',
      gst_rate: Math.max(0, number(value(row, 'GST Rate (%)'))),
      cost_price: Math.max(0, number(value(row, 'Valuation Rate'))),
      price: Math.max(0, number(value(row, 'Standard Selling Rate'))),
      stock: Math.max(0, number(value(row, 'Opening Stock'))),
      hsn_code: value(row, 'HSN Code').trim(),
      description: value(row, 'Description').trim(),
      created_at: new Date(),
      updated_at: new Date(),
    };
    await addDoc('products', product);
    if (sku) knownSkus.add(sku.toLowerCase());
    imported += 1;
  }
  return { imported, skipped, total: data.length };
}

router.post('/products/import-electricals-csv', async (_req: Request, res: Response) => {
  try {
    res.json(await importItemsCsv());
  } catch (error) {
    res.status(400).json({ error: String(error) });
  }
});

export default router;
