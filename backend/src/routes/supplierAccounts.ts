import { getAllDocs, getDocById } from '../db/localdb.js';

// Opening balances are account entries only: never purchases or stock receipts.
export function openingAccount(profile: any): any {
  return { id: `opening:${profile.id}`, supplier: profile.name, entry_type: 'opening_balance', reference: 'Old pending balance', date: profile.opening_date, total: Number(profile.opening_amount), lines: [], notes: profile.opening_notes || '' };
}
export async function supplierAccounts(): Promise<any[]> {
  const [purchases, profiles] = await Promise.all([getAllDocs<any>('purchases'), getAllDocs<any>('supplier_profiles')]);
  return [...purchases, ...profiles.filter(p => Number(p.opening_amount) > 0).map(openingAccount)];
}
export async function supplierAccount(id: string): Promise<any> {
  if (!id.startsWith('opening:')) return getDocById<any>('purchases', id);
  const profile = await getDocById<any>('supplier_profiles', id.slice(8));
  return profile && Number(profile.opening_amount) > 0 ? openingAccount(profile) : null;
}
