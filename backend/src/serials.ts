// Per-unit serial numbers (TVs, fridges, phones...). Each physical unit is one
// record in `serial_units`: received in stock by a purchase, marked sold by the
// invoice that picked it, and released back to stock when that invoice is
// edited, deleted or returned. Stock counts stay on the product as before; serial
// units are extra detail for warranty and "which TV did we sell to whom".
import { randomUUID as uuid } from 'crypto';
import { getAllDocs, getBatch, collections } from './db/localdb.js';

type Batch = ReturnType<typeof getBatch>;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/** Comparable form: no spaces, upper case. "r4aw 80123" and "R4AW80123" are the same unit. */
export const serialKey = (value: unknown) => String(value ?? '').replace(/\s+/g, '').toUpperCase();

/** Clean, de-duplicated serial list from a line (undefined when the line has none). */
export function cleanSerials(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>(), out: string[] = [];
  for (const raw of value) {
    const serial = serialKey(raw).slice(0, 60);
    if (serial && !seen.has(serial)) { seen.add(serial); out.push(serial); }
  }
  return out.length ? out : undefined;
}

const unitsOf = (lines: any[] | undefined) =>
  (lines || []).flatMap((line: any) => (cleanSerials(line?.serials) || []).map((serial) => ({ product_id: String(line.product_id || ''), serial, description: String(line.description || 'item') })));

function tooMany(lines: any[] | undefined): string | null {
  for (const line of lines || []) {
    const count = cleanSerials(line?.serials)?.length || 0;
    if (count && !line.product_id) return `Serial numbers can only be picked for catalogue products (${line.description || 'item'}).`;
    if (count > Number(line.quantity)) return `${line.description || 'Item'}: ${count} serial numbers for quantity ${line.quantity}.`;
  }
  return null;
}

/** Purchase received: add one in-stock unit per serial. Returns an error message or null. */
export async function receiveSerials(batch: Batch, purchase: any, lines: any[], names: Map<string, string>): Promise<string | null> {
  const problem = tooMany(lines);
  if (problem) return problem;
  const incoming = unitsOf(lines);
  if (!incoming.length) return null;
  const units = await getAllDocs<any>('serial_units');
  const seen = new Set<string>();
  for (const unit of incoming) {
    const key = unit.product_id + '|' + unit.serial;
    if (seen.has(key)) return `Serial ${unit.serial} is entered twice in this purchase.`;
    seen.add(key);
    if (units.some((u) => u.product_id === unit.product_id && u.serial === unit.serial && u.status === 'in_stock'))
      return `Serial ${unit.serial} of ${names.get(unit.product_id) || unit.description} is already in stock.`;
  }
  for (const unit of incoming) {
    const line = lines.find((l: any) => String(l.product_id) === unit.product_id);
    const id = uuid();
    batch.set(collections.serialUnits().doc(id), {
      id, product_id: unit.product_id, product_name: names.get(unit.product_id) || unit.description, serial: unit.serial,
      status: 'in_stock', purchase_id: purchase.id, purchase_reference: purchase.reference || '', supplier: purchase.supplier || '',
      cost_price: Number(line?.cost_price) || 0, received_date: purchase.date || today(),
      invoice_id: '', invoice_number: '', customer_name: '', sold_date: '', created_at: new Date(), updated_at: new Date(),
    });
  }
  return null;
}

/**
 * Invoice saved, edited, deleted or returned: move serial units between in_stock
 * and sold so they match the invoice's current lines. `now` is empty when the
 * invoice is deleted or fully returned. Returns an error message or null.
 */
export async function moveSoldSerials(batch: Batch, invoice: any, previous: any, removed: boolean): Promise<string | null> {
  const nowLines = removed || invoice?.returned_at ? [] : invoice?.lines || [];
  const problem = tooMany(nowLines);
  if (problem) return problem;
  const now = unitsOf(nowLines), before = unitsOf(previous?.lines);
  if (!now.length && !before.length) return null;
  const key = (u: { product_id: string; serial: string }) => u.product_id + '|' + u.serial;
  const nowKeys = new Set(now.map(key)), beforeKeys = new Set(before.map(key));
  if (nowKeys.size < now.length) return 'The same serial number is picked on two items. Pick a different unit for one of them.';
  const units = await getAllDocs<any>('serial_units');
  const invoiceId = invoice?.id || previous?.id;
  for (const unit of now.filter((u) => !beforeKeys.has(key(u)))) {
    const record = units.find((u) => u.product_id === unit.product_id && u.serial === unit.serial && u.status === 'in_stock');
    if (!record) return `Serial ${unit.serial} (${unit.description}) is not in stock. Pick another serial number.`;
    batch.update(collections.serialUnits().doc(record.id), {
      status: 'sold', invoice_id: invoiceId, invoice_number: String(invoice.number || ''), customer_name: String(invoice.customer_name || 'Walk-in'),
      sold_date: String(invoice.issue_date || today()), updated_at: new Date(),
    });
  }
  for (const unit of before.filter((u) => !nowKeys.has(key(u)))) {
    const record = units.find((u) => u.product_id === unit.product_id && u.serial === unit.serial && u.status === 'sold' && u.invoice_id === invoiceId);
    if (record) batch.update(collections.serialUnits().doc(record.id), { status: 'in_stock', invoice_id: '', invoice_number: '', customer_name: '', sold_date: '', updated_at: new Date() });
  }
  return null;
}

/** Partial return: put the named serials of this invoice back in stock. */
export async function releaseSerials(batch: Batch, invoiceId: string, items: { product_id: string; serials: string[] }[]) {
  const wanted = items.flatMap((item) => (cleanSerials(item.serials) || []).map((serial) => ({ product_id: item.product_id, serial })));
  if (!wanted.length) return;
  const units = await getAllDocs<any>('serial_units');
  for (const unit of wanted) {
    const record = units.find((u) => u.product_id === unit.product_id && u.serial === unit.serial && u.status === 'sold' && u.invoice_id === invoiceId);
    if (record) batch.update(collections.serialUnits().doc(record.id), { status: 'in_stock', invoice_id: '', invoice_number: '', customer_name: '', sold_date: '', updated_at: new Date() });
  }
}
