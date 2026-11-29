// GST return working files (GSTR-1 B2B / B2CS / HSN, GSTR-3B 3.1(a)) and profit
// summaries, calculated from saved invoices. These are working files for the
// accountant: returns and credit notes are listed separately for adjustment.

export const STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
};
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const num = (value: unknown) => Number(value) || 0;
const placeOfSupply = (code: string) => (code && STATES[code] ? `${code}-${STATES[code]}` : '');
const gstDate = (iso: string) => {
  const d = new Date(iso + 'T00:00:00');
  return Number.isFinite(d.getTime())
    ? `${String(d.getDate()).padStart(2, '0')}-${d.toLocaleString('en-GB', { month: 'short' })}-${d.getFullYear()}`
    : iso;
};
const validGstin = (value: unknown) =>
  /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(
    String(value || '')
      .trim()
      .toUpperCase(),
  );

export function invoicesInPeriod(invoices: any[], from: string, to: string) {
  return invoices.filter(
    (i) => !i.deleted_at && !i.emi_id && (!from || i.issue_date >= from) && (!to || i.issue_date <= to),
  );
}

/** Per invoice and GST rate: taxable value and tax split for the place of supply. */
function rateRows(invoice: any, shopState: string) {
  const igst = invoice.gst_type === 'igst';
  const groups = new Map<number, { rate: number; taxable: number; tax: number }>();
  for (const line of invoice.lines || []) {
    const rate = num(line.gst_rate);
    const row = groups.get(rate) || { rate, taxable: 0, tax: 0 };
    row.taxable += num(line.taxable_amount ?? line.line_total);
    row.tax += num(line.tax_amount);
    groups.set(rate, row);
  }
  const customerState = validGstin(invoice.customer_gstin) ? String(invoice.customer_gstin).slice(0, 2) : '';
  const state = customerState || (igst ? '' : shopState);
  return [...groups.values()].map((row) => ({
    ...row,
    taxable: round(row.taxable),
    tax: round(row.tax),
    state,
    igst: igst ? round(row.tax) : 0,
    cgst: igst ? 0 : round(row.tax / 2),
    sgst: igst ? 0 : round(row.tax - round(row.tax / 2)),
  }));
}

export function gstReport(invoices: any[], returns: any[], shopGstin: string) {
  const shopState = validGstin(shopGstin) ? shopGstin.slice(0, 2) : '24';
  const b2b: any[] = [],
    b2cs = new Map<string, any>(),
    hsn = new Map<string, any>();
  const summary = { taxable: 0, igst: 0, cgst: 0, sgst: 0, invoices: 0, nonGst: 0 };
  const warnings = new Set<string>();
  for (const invoice of invoices) {
    summary.invoices++;
    const rows = rateRows(invoice, shopState);
    const registered = validGstin(invoice.customer_gstin);
    if (invoice.customer_gstin && !registered)
      warnings.add(
        `Invoice ${invoice.number}: customer GSTIN "${invoice.customer_gstin}" is not valid, so it is reported as B2C.`,
      );
    if (invoice.gst_type === 'unspecified' && num(invoice.tax_total) > 0)
      warnings.add('Some invoices have GST type "unspecified"; they are treated as intra-state (CGST + SGST).');
    for (const row of rows) {
      if (row.rate === 0) {
        summary.nonGst += row.taxable;
        continue;
      }
      summary.taxable += row.taxable;
      summary.igst += row.igst;
      summary.cgst += row.cgst;
      summary.sgst += row.sgst;
      if (registered) {
        b2b.push({
          gstin: String(invoice.customer_gstin).toUpperCase(),
          name: invoice.customer_name || '',
          number: invoice.number,
          date: gstDate(invoice.issue_date),
          value: round(num(invoice.total)),
          pos: placeOfSupply(row.state),
          rate: row.rate,
          taxable: row.taxable,
          igst: row.igst,
          cgst: row.cgst,
          sgst: row.sgst,
        });
      } else {
        if (!row.state)
          warnings.add(
            `Invoice ${invoice.number}: IGST to an unregistered customer without a state; add the customer's state for B2C reporting.`,
          );
        const key = row.state + '|' + row.rate,
          current = b2cs.get(key) || {
            pos: placeOfSupply(row.state) || 'Unknown',
            rate: row.rate,
            taxable: 0,
            igst: 0,
            cgst: 0,
            sgst: 0,
          };
        current.taxable += row.taxable;
        current.igst += row.igst;
        current.cgst += row.cgst;
        current.sgst += row.sgst;
        b2cs.set(key, current);
      }
    }
    const igst = invoice.gst_type === 'igst';
    for (const line of invoice.lines || []) {
      const code = String(line.hsn_code || '').trim() || 'NO-HSN';
      if (code === 'NO-HSN' && num(line.gst_rate) > 0)
        warnings.add('Some taxable items have no HSN code; set HSN codes on products.');
      const key = code + '|' + num(line.gst_rate),
        tax = num(line.tax_amount);
      const current = hsn.get(key) || {
        hsn: code,
        description: line.description || '',
        uqc: String(line.unit || 'NOS').toUpperCase(),
        quantity: 0,
        value: 0,
        taxable: 0,
        rate: num(line.gst_rate),
        igst: 0,
        cgst: 0,
        sgst: 0,
      };
      current.quantity += num(line.quantity);
      current.taxable += num(line.taxable_amount ?? line.line_total);
      current.value += num(line.line_total);
      if (igst) current.igst += tax;
      else {
        current.cgst += round(tax / 2);
        current.sgst += round(tax - round(tax / 2));
      }
      hsn.set(key, current);
    }
  }
  const fix = (row: any): any =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'number' ? round(v) : v]));
  const credit = returns.reduce(
    (n, r) => ({ amount: n.amount + num(r.amount), tax: n.tax + num(r.tax_amount ?? r.returned_tax) }),
    { amount: 0, tax: 0 },
  );
  return {
    b2b: b2b.map(fix),
    b2cs: [...b2cs.values()].map(fix),
    hsn: [...hsn.values()].map(fix),
    summary: fix(summary),
    credit: fix(credit),
    warnings: [...warnings],
  };
}

export function profitReport(invoices: any[], products: any[]) {
  const category = new Map(products.map((p) => [p.id, p.category || 'Uncategorised']));
  const byProduct = new Map<string, any>(),
    byCategory = new Map<string, any>(),
    byMonth = new Map<string, any>();
  let missingCost = 0;
  const add = (map: Map<string, any>, key: string, revenue: number, cost: number, quantity: number) => {
    const row = map.get(key) || { key, revenue: 0, cost: 0, quantity: 0 };
    row.revenue += revenue;
    row.cost += cost;
    row.quantity += quantity;
    map.set(key, row);
  };
  for (const invoice of invoices) {
    if (invoice.returned_at) continue;
    for (const line of invoice.lines || []) {
      if (line.description === 'Installment file charge' && !line.product_id) continue;
      const revenue = num(line.taxable_amount ?? line.line_total),
        quantity = num(line.quantity),
        cost = num(line.cost_price) * quantity;
      if (!num(line.cost_price)) missingCost++;
      add(byProduct, line.description || 'Item', revenue, cost, quantity);
      add(
        byCategory,
        line.product_id ? category.get(line.product_id) || 'Uncategorised' : 'Not from catalogue',
        revenue,
        cost,
        quantity,
      );
      add(byMonth, String(invoice.issue_date || '').slice(0, 7), revenue, cost, quantity);
    }
  }
  const rows = (map: Map<string, any>) =>
    [...map.values()]
      .map((row) => ({
        ...row,
        revenue: round(row.revenue),
        cost: round(row.cost),
        profit: round(row.revenue - row.cost),
        margin: row.revenue ? round(((row.revenue - row.cost) / row.revenue) * 100) : 0,
      }))
      .sort((a, b) => b.profit - a.profit);
  const total = rows(byMonth).reduce((n, r) => ({ revenue: n.revenue + r.revenue, cost: n.cost + r.cost }), {
    revenue: 0,
    cost: 0,
  });
  return {
    products: rows(byProduct),
    categories: rows(byCategory),
    months: rows(byMonth).sort((a, b) => a.key.localeCompare(b.key)),
    total: { ...total, profit: round(total.revenue - total.cost) },
    missingCost,
  };
}

export function toCsv(headers: string[], rows: any[][]) {
  const cell = (value: unknown) => {
    const text = String(value ?? '');
    return /[",\n]/.test(text) || /^[=+\-@]/.test(text)
      ? `"${(/^[=+\-@]/.test(text) ? "'" : '') + text.replace(/"/g, '""')}"`
      : text;
  };
  return '﻿' + [headers, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
}

export function gstCsvFiles(report: ReturnType<typeof gstReport>) {
  return {
    'gstr1-b2b.csv': toCsv(
      [
        'GSTIN of Recipient',
        'Receiver Name',
        'Invoice Number',
        'Invoice date',
        'Invoice Value',
        'Place Of Supply',
        'Reverse Charge',
        'Invoice Type',
        'Rate',
        'Taxable Value',
        'Integrated Tax',
        'Central Tax',
        'State/UT Tax',
        'Cess Amount',
      ],
      report.b2b.map((r) => [
        r.gstin,
        r.name,
        r.number,
        r.date,
        r.value,
        r.pos,
        'N',
        'Regular B2B',
        r.rate,
        r.taxable,
        r.igst,
        r.cgst,
        r.sgst,
        0,
      ]),
    ),
    'gstr1-b2cs.csv': toCsv(
      [
        'Type',
        'Place Of Supply',
        'Rate',
        'Taxable Value',
        'Integrated Tax',
        'Central Tax',
        'State/UT Tax',
        'Cess Amount',
      ],
      report.b2cs.map((r) => ['OE', r.pos, r.rate, r.taxable, r.igst, r.cgst, r.sgst, 0]),
    ),
    'gstr1-hsn.csv': toCsv(
      [
        'HSN',
        'Description',
        'UQC',
        'Total Quantity',
        'Total Value',
        'Rate',
        'Taxable Value',
        'Integrated Tax Amount',
        'Central Tax Amount',
        'State/UT Tax Amount',
        'Cess Amount',
      ],
      report.hsn.map((r) => [
        r.hsn,
        r.description,
        r.uqc,
        r.quantity,
        r.value,
        r.rate,
        r.taxable,
        r.igst,
        r.cgst,
        r.sgst,
        0,
      ]),
    ),
    'gstr3b-summary.csv': toCsv(
      ['Section', 'Taxable Value', 'Integrated Tax', 'Central Tax', 'State/UT Tax', 'Cess'],
      [
        [
          '3.1(a) Outward taxable supplies (other than zero rated, nil rated and exempted)',
          report.summary.taxable,
          report.summary.igst,
          report.summary.cgst,
          report.summary.sgst,
          0,
        ],
        ['3.1(c) Other outward supplies (nil rated, exempted)', report.summary.nonGst, 0, 0, 0, 0],
        [
          'Returns / credit notes recorded in this period (adjust separately)',
          report.credit.amount,
          '',
          '',
          report.credit.tax ? `Tax ${report.credit.tax}` : '',
          '',
        ],
      ],
    ),
  };
}
