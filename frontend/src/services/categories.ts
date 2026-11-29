export const categoryName = (value: unknown) =>
  String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ');
export const categoryKey = (value: unknown) => categoryName(value).toLowerCase();
export function productNames(values: unknown[]) {
  const names = new Map<string, string>();
  for (const value of values) {
    const name = categoryName(value);
    if (name && !names.has(categoryKey(name))) names.set(categoryKey(name), name);
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b));
}

export const productCategories = (products: { category?: string }[], draft = '') =>
  productNames([...products.map((product) => product.category), draft]);
export const productBrands = (products: { brand?: string }[], draft = '') =>
  productNames([...products.map((product) => product.brand), draft]);
