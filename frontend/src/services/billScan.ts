// Reads a photo of a supplier bill, delivery challan or payment receipt with
// Gemini (the Counter Bot's free API key) and returns structured data for the
// review screen. Nothing is saved here: the user checks everything first.
import { generateJson } from '../robot/gemini';
import { loadSettings } from '../robot/settings';

export type ScanKind = 'purchase_bill' | 'delivery_challan' | 'payment_receipt' | 'unknown';
export interface ScannedItem {
  description: string;
  brand: string;
  /** The supplier's item / product / part code for this line (becomes the product's item code). */
  item_code: string;
  model_number: string;
  hsn_code: string;
  quantity: number;
  unit: string;
  rate: number;
  /** Supplier discount on this line in rupees (from Disc. % or Disc. amount). */
  discount: number;
  discount_percent: number;
  gst_rate: number;
  amount: number;
  serial_numbers: string[];
}
export interface ScanResult {
  document_type: ScanKind;
  supplier_name: string;
  supplier_gstin: string;
  supplier_address: string;
  supplier_phone: string;
  supplier_email: string;
  document_number: string;
  date: string;
  prices_include_gst: boolean;
  items: ScannedItem[];
  bill_total: number;
  /** Signed: "Less: Round off (-)0.68" is -0.68. */
  round_off: number;
  amount_paid: number;
  payment_mode: string;
  payment_reference: string;
  unclear: string;
}

/** The stronger model is slower and has a small free daily limit; used for "read again carefully". */
export const CAREFUL_MODEL = 'gemini-flash-latest';

const str = (description: string) => ({ type: 'STRING', description });
const num = (description: string) => ({ type: 'NUMBER', description });
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    document_type: {
      type: 'STRING',
      enum: ['purchase_bill', 'delivery_challan', 'payment_receipt', 'unknown'],
      description:
        'purchase_bill = tax invoice / bill for goods bought. delivery_challan = challan or delivery note listing goods delivered (often to be paid later). payment_receipt = receipt or slip for money paid to the supplier, with no goods list.',
    },
    supplier_name: str('Name of the supplier / seller (the business that issued the paper), not the buyer'),
    supplier_gstin: str('Supplier GSTIN (15 characters) of the SELLER, not the buyer/consignee GSTIN'),
    supplier_address: str('Supplier full address with town, district and state, on one line'),
    supplier_phone: str('Supplier phone / mobile number if printed'),
    supplier_email: str('Supplier email if printed'),
    document_number: str('Bill / invoice / challan / receipt number'),
    date: str(
      'Document date as YYYY-MM-DD. Indian dates are written day first (05/11/2026 = 2026-11-05). Empty if not shown.',
    ),
    prices_include_gst: {
      type: 'BOOLEAN',
      description:
        'true if the item rates already include GST (MRP-style, or GST shown only as part of the total); false if GST is added on top of the item rates (taxable value + CGST/SGST/IGST).',
    },
    items: {
      type: 'ARRAY',
      description: 'Every goods line. Empty for a payment receipt.',
      items: {
        type: 'OBJECT',
        properties: {
          description: str('Item name as written, e.g. "LED TV 43 inch Smart"'),
          brand: str('Brand if known, e.g. Samsung, LG, Havells'),
          item_code: str(
            'The item / product / part code for this line from an "Item Code", "Product Code", "Part No.", "Code" or "Cat. No." column, e.g. HVL-SF-1200. Not the HSN code and not the line number. Empty if none.',
          ),
          model_number: str(
            'Model number of the product, e.g. UA43DUE70BKLXL. Often printed inside the item name ("Samsung 43 inch UA43DUE70BKLXL"): copy it from there too, and keep it in the description as well. Empty if none.',
          ),
          hsn_code: str('HSN / SAC code if printed'),
          quantity: num('Quantity'),
          unit: str('Unit if printed: Nos, Pcs, Box, Mtr, Roll, Set'),
          rate: num(
            'Price per single unit exactly as printed in the Rate column, BEFORE any discount (before or after GST, see prices_include_gst)',
          ),
          discount_percent: num(
            'Discount percent for this line from a "Disc. %" / "Disc" column, e.g. 8.25. 0 if none.',
          ),
          discount_amount: num(
            'Discount in rupees for this line if printed as an amount instead of a percent. 0 if none.',
          ),
          gst_rate: num(
            'Total GST percent for this line, e.g. 18 (CGST 9% + SGST 9% = 18). Many bills print GST only in the tax summary at the bottom: then use that rate. Never put the discount percent here. 0 only if the bill has no GST.',
          ),
          amount: num('Line amount as printed in the Amount column (after discount, before GST on most tax invoices)'),
          serial_numbers: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description:
              'Serial numbers / S.No / IMEI / SR numbers written for this line, one entry per unit. Copy exactly, character by character. Empty if none.',
          },
        },
        required: ['description', 'quantity', 'rate'],
      },
    },
    bill_total: num('Grand total / net amount payable of the document. For a receipt, the amount received.'),
    round_off: num(
      'Round off amount as a signed number: "Less: Round off (-)0.68" or "Round off -0.68" is -0.68; "Round off 0.32" is 0.32. 0 if none.',
    ),
    gst_summary_rate: num(
      'Total GST percent from the tax summary table (CGST rate + SGST rate, or IGST rate). 0 if none.',
    ),
    amount_paid: num('Amount already paid that the paper shows (cash paid, advance, amount received). 0 if not shown.'),
    payment_mode: str('Cash, UPI, Cheque, Bank transfer, or empty'),
    payment_reference: str('Cheque number / UTR / transaction id if shown'),
    unclear: str('Short note of anything you could not read clearly or had to guess. Empty if all clear.'),
  },
  required: ['document_type', 'supplier_name', 'items', 'bill_total'],
};

const PROMPT = `You read papers for ShopSuite, an electronics and electricals shop in Gujarat, India. The photo(s) show ONE paper (several photos = its pages in order), the shop received from one of its suppliers: a purchase bill (tax invoice), a delivery challan, or a receipt for money the shop paid to the supplier.
Extract the data exactly as written. It may be printed or handwritten, in English, Gujarati or Hindi, with Indian number formats (1,25,000).
Rules:
- Never invent values. If something is not on the paper or you cannot read it, leave it empty (or 0) and mention it in "unclear".
- The supplier is the business that issued the paper (letterhead / "From" / seller), never the buyer "ShopSuite".
- Copy model numbers and serial numbers character by character. Do not "correct" them. Keep each unit's serial as its own entry.
- For every goods line, fill item_code when the paper has a code column, and model_number whenever a model is printed, even inside the item name. These codes are how the shop finds the product in stock.
- Quantities and rates are numbers only, without ₹ or commas.
- Read every column: a "Disc. %" or "Disc" column is a discount, not GST. GST usually appears as CGST/SGST/IGST rows or in the HSN tax summary table.
- If the paper only acknowledges money paid by the shop and lists no goods, it is a payment_receipt; put the paid amount in bill_total and amount_paid.`;

/** Shrink a phone photo so it uploads fast but keeps small serial-number text readable. */
export async function preparePhoto(file: File): Promise<{ base64: string; mimeType: string; preview: string }> {
  if (file.type === 'application/pdf') {
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(new Error('Could not open the PDF.'));
      reader.readAsDataURL(file);
    });
    return { base64, mimeType: 'application/pdf', preview: '' };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('That file is not a photo the app can open. Use a JPG or PNG photo.'));
      img.src = url;
    });
    const longest = 2000;
    const scale = Math.min(1, longest / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const preview = canvas.toDataURL('image/jpeg', 0.85);
    return { base64: preview.split(',')[1], mimeType: 'image/jpeg', preview };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const n = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
const s = (value: unknown) => String(value ?? '').trim();
/** A code column that only repeats the HSN code, or holds a bare line number, is not an item code. */
const itemCode = (value: unknown, hsn: unknown) => {
  const code = s(value);
  if (!code || /^\d{1,3}$/.test(code)) return '';
  return code.replace(/\s/g, '') === s(hsn).replace(/\s/g, '') ? '' : code;
};

export async function scanDocument(
  files: { base64: string; mimeType: string }[],
  careful = false,
): Promise<ScanResult> {
  const settings = loadSettings();
  if (!settings.apiKey)
    throw new Error(
      'Add the Gemini API key first: open the Counter Bot, tap ⋯ then the settings icon, and paste the key.',
    );
  const raw = await generateJson<any>({
    apiKey: settings.apiKey,
    model: careful ? CAREFUL_MODEL : settings.model,
    prompt: PROMPT,
    files,
    schema: SCHEMA,
  });
  return normalizeScan(raw);
}

/** Clean up Gemini's raw answer: numbers, discounts, GST rate from the tax summary, round off. */
export function normalizeScan(raw: any): ScanResult {
  const kinds: ScanKind[] = ['purchase_bill', 'delivery_challan', 'payment_receipt', 'unknown'];
  const date = s(raw.date);
  const summaryRate = Math.min(100, Math.max(0, n(raw.gst_summary_rate)));
  return {
    document_type: kinds.includes(raw.document_type) ? raw.document_type : 'unknown',
    supplier_name: s(raw.supplier_name),
    supplier_gstin: s(raw.supplier_gstin).toUpperCase().replace(/\s/g, ''),
    supplier_address: s(raw.supplier_address),
    supplier_phone: s(raw.supplier_phone),
    supplier_email: s(raw.supplier_email),
    document_number: s(raw.document_number),
    date: /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) ? date : '',
    prices_include_gst: raw.prices_include_gst !== false,
    items: (Array.isArray(raw.items) ? raw.items : [])
      .map((item: any) => {
        const quantity = n(item.quantity) || 1,
          rate = n(item.rate),
          amount = n(item.amount),
          percent = Math.min(100, Math.max(0, n(item.discount_percent)));
        const gross = round(quantity * rate);
        // Take the discount from the printed line amount when it agrees with the percent:
        // that reproduces the supplier's own paise exactly.
        let discount = n(item.discount_amount);
        if (!discount && percent) {
          const byPercent = round((gross * percent) / 100);
          discount =
            amount > 0 && amount < gross && Math.abs(gross - amount - byPercent) <= 1
              ? round(gross - amount)
              : byPercent;
        }
        discount = Math.min(gross, Math.max(0, discount));
        let gst = Math.min(100, Math.max(0, n(item.gst_rate)));
        // A rate equal to the discount percent is the Disc. % column read as GST.
        if (summaryRate && (!gst || (percent && gst === percent))) gst = summaryRate;
        return {
          description: s(item.description),
          brand: s(item.brand),
          item_code: itemCode(item.item_code, item.hsn_code),
          model_number: s(item.model_number),
          hsn_code: s(item.hsn_code),
          quantity,
          unit: s(item.unit),
          rate,
          discount,
          discount_percent: percent || (gross ? round((discount / gross) * 100) : 0),
          gst_rate: gst,
          amount,
          serial_numbers: (Array.isArray(item.serial_numbers) ? item.serial_numbers : []).map(s).filter(Boolean),
        };
      })
      .filter((item: ScannedItem) => item.description),
    bill_total: n(raw.bill_total),
    round_off: Math.abs(n(raw.round_off)) <= 10 ? round(n(raw.round_off)) : 0,
    amount_paid: n(raw.amount_paid),
    payment_mode: s(raw.payment_mode),
    payment_reference: s(raw.payment_reference),
    unclear: s(raw.unclear),
  };
}
