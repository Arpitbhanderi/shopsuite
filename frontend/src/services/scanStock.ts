// How a scanned bill line becomes stock: which existing product it is, and which
// of its codes (item code, model number, brand, HSN) the product still lacks.
// Pure functions so the rules can be checked without a camera or Gemini.
import { smartRank } from './smartSearch';

export interface ScannedCodes {
  description: string;
  brand: string;
  item_code: string;
  model_number: string;
  hsn_code: string;
}

/** Codes compare without spaces, dashes or case: "UA-43 due70" equals "UA43DUE70". */
export const productCode = (value: unknown) =>
  String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

const usable = (value: unknown) => productCode(value).length >= 4;

/**
 * The existing product this line is, when its item code or model number says so for certain;
 * otherwise 'new', with the closest product by name as a suggestion the user can pick.
 */
export function matchScannedProduct(item: ScannedCodes, products: any[]): { product_id: string; suggestion: string } {
  const itemCode = productCode(item.item_code),
    model = productCode(item.model_number);
  const exact =
    (usable(itemCode) &&
      products.find((p) => productCode(p.sku) === itemCode || productCode(p.model_number) === itemCode)) ||
    (usable(model) &&
      products.find(
        (p) => productCode(p.model_number) === model || productCode(p.sku) === model || productCode(p.name).includes(model),
      ));
  if (exact) return { product_id: exact.id, suggestion: '' };
  const query = `${item.brand} ${item.model_number} ${item.description}`.trim();
  const best = query
    ? smartRank(products, query, (p) => `${p.name} ${p.brand || ''} ${p.model_number || ''} ${p.sku || ''}`)[0]
    : null;
  return { product_id: 'new', suggestion: best?.id || '' };
}

/**
 * Codes from the bill that the product does not have yet. Filled in, never overwritten:
 * a code the shop typed itself always wins over what was read from a photo.
 */
export function missingProductCodes(
  product: any,
  line: { sku: string; model_number: string; brand: string; hsn_code: string },
): Partial<Record<'sku' | 'model_number' | 'brand' | 'hsn_code', string>> {
  const patch: Partial<Record<'sku' | 'model_number' | 'brand' | 'hsn_code', string>> = {};
  for (const key of ['sku', 'model_number', 'brand', 'hsn_code'] as const) {
    const value = String(line[key] || '').trim();
    if (value && !String(product?.[key] || '').trim()) patch[key] = value;
  }
  return patch;
}

/**
 * Two lines of one bill that are the same new product (same item code or model,
 * or with no code, the same name) are created once and both add to its stock.
 */
export const newProductKey = (line: { sku: string; model_number: string; name?: string }) => {
  const key = productCode(line.sku) || productCode(line.model_number);
  if (key.length >= 4) return `code:${key}`;
  const name = productCode(line.name);
  return name.length >= 4 ? `name:${name}` : '';
};
