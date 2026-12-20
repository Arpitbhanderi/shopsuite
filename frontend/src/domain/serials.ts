import type { Invoice, InvoiceLine } from '../types/index';
import { warrantyEnd } from '../services/schedules';

/** The bill and line a serial number was sold on, if any. */
export function findSerialSale(invoices: Invoice[], serial: string): { invoice: Invoice; line: InvoiceLine } | null {
  const key = serial.trim().toLowerCase();
  if (!key) return null;
  for (const invoice of invoices) {
    if (invoice.deleted_at) continue;
    for (const line of invoice.lines || []) {
      const list = [...(line.serials || []), ...String(line.serial_number || '').split(/[,\s]+/)].map((s) => s.toLowerCase());
      if (list.includes(key)) return { invoice, line };
    }
  }
  return null;
}

/** The date the warranty on a sold serial ends ('' when the bill gave none). */
export const saleWarrantyEnd = (sale: { invoice: Invoice; line: InvoiceLine } | null) =>
  sale ? warrantyEnd(String(sale.invoice.issue_date), Number(sale.line.warranty_months) || 0) : '';
