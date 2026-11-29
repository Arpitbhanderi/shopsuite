import { paise } from './creditPayments.js';
export const normalizeKhataText=(v:any)=>String(v||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('en-IN');
export interface KhataRow {date:string;name:string;details:string;debit:number;credit:number;occurrence:number;source_row:number;customer_id?:string;create_customer?:boolean}
export function khataKey(row:KhataRow){return JSON.stringify([normalizeKhataText(row.name),row.date,normalizeKhataText(row.details)==='-'?'':normalizeKhataText(row.details),paise(row.debit),paise(row.credit),row.occurrence]);}
export function validateKhataRow(row:KhataRow){
  if(!row||!String(row.name||'').trim()||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||!Number.isFinite(Date.parse(row.date))||new Date(row.date).toISOString().slice(0,10)!==row.date)return 'A customer name and valid transaction date are required.';
  if(!Number.isFinite(row.debit)||!Number.isFinite(row.credit)||row.debit<0||row.credit<0||!((row.debit>0)!==(row.credit>0))||Math.abs(row.debit*100-paise(row.debit))>0.00001||Math.abs(row.credit*100-paise(row.credit))>0.00001)return 'Each row must contain one positive debit or credit with at most two decimal places.';
  if(!Number.isInteger(row.occurrence)||row.occurrence<1)return 'Invalid transaction occurrence.';
  return '';
}
