import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { dispatch } from '../frontend/src/firebase/business-engine.js';
import { allocateCreditPayment } from '../backend/dist/creditPayments.js';

let store={customers:{c:{id:'c',name:'Browser Customer'}},invoices:{bill:{id:'bill',customer_id:'c',number:'CDS-1',sale_type:'credit',issue_date:'2026-01-01',total:100,paid_amount:0,remaining_amount:100}}};
async function request(method,url,body={}){
  const working=structuredClone(store);
  const reply=await dispatch(method,url,body,{store:working,sequences:{},load:async()=>{},loadDoc:async()=>{},query:async(name,field,value)=>Object.values(working[name]||{}).filter(r=>r[field]===value)},{id:'owner',role:'owner'});
  if(reply.status<400)store=working;
  return reply;
}
const row={date:'2026-11-01',name:'Browser Customer',details:'received',debit:0,credit:30,occurrence:1,source_row:4,customer_id:'c'};
assert.equal((await request('POST','/invoices/khata-import/preview',{rows:[row]})).data.rows[0].status,'new');
assert.equal((await request('POST','/invoices/khata-import/commit',{rows:[row]})).data.imported,1);
assert.equal((await request('POST','/invoices/khata-import/commit',{rows:[row]})).data.skipped,1);
const account=(await request('GET','/shop/credit-accounts')).data[0];assert.equal(account.balance,70);assert.equal(account.invoices[0].remaining_amount,70);
const body={amount:50,mode:'Cash',payment_date:'2026-11-06',notes:'',order:'oldest',request_id:randomUUID(),allocations:allocateCreditPayment(account.invoices,50)};
assert.equal((await request('POST','/invoices/customer/c/payment',body)).status,201);
assert.equal((await request('POST','/invoices/customer/c/payment',body)).status,200);
assert.equal((await request('GET','/shop/credit-accounts')).data[0].balance,20);
assert.equal(store.invoices.bill.paid_amount,50);assert.equal(store.invoices.bill.remaining_amount,50);
assert.equal((await request('POST','/invoices/bill/payments',{amount:30})).status,400);
assert.equal((await request('POST','/invoices/khata-import/commit',{rows:[{...row,credit:0,debit:40,details:'new debt',occurrence:1}]})).data.imported,1);
assert.equal((await request('GET','/shop/credit-accounts')).data[0].balance,60);
assert.equal((await request('GET','/shop/overview')).data.outstanding,60);
console.log('PASS: generated Firebase browser engine import/dedup, ledger net balances, account payment retries, original invoice updates and single-bill overpayment protection. In-memory fixture only.');
