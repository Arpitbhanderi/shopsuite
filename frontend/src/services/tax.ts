export function documentTotals(lines: any[], discount = 0) {
  const gross = lines.reduce(
    (sum, line) => sum + Math.max(0, Number(line.quantity) * Number(line.rate) - Number(line.discount || 0)),
    0,
  );
  const factor = gross ? Math.max(0, 1 - discount / gross) : 1;
  let subtotal = 0,
    taxable = 0,
    tax = 0;
  const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
  for (const line of lines) {
    const base = Math.max(0, Number(line.quantity) * Number(line.rate) - Number(line.discount || 0));
    const rate = Number(line.gst_rate || 0) / 100;
    const originalTaxable = line.price_includes_gst !== false ? base / (1 + rate) : base;
    subtotal += originalTaxable;
    const lineTaxable = round(originalTaxable * factor);
    taxable += lineTaxable;
    tax += round(lineTaxable * rate);
  }
  return {
    base: gross,
    subtotal: round(subtotal),
    taxable: round(taxable),
    tax: round(tax),
    total: round(taxable + tax),
  };
}
