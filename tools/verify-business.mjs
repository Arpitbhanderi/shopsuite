import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.EMI_DATA_DIR=mkdtempSync(path.join(os.tmpdir(),'shopsuite-business-'));
const {default:app}=await import('../backend/dist/app.js');
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base=`http://127.0.0.1:${server.address().port}/api`;
const date=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
async function request(route,body,method=body===undefined?'GET':'POST',status=body===undefined?200:201){const r=await fetch(base+route,{method,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await r.json();assert.equal(r.status,status,JSON.stringify(data));return data;}
try {
const customer=await request('/customers',{name:'Business Test',mobile:'9876543210',address:'Test'});
const product=await request('/products',{name:'Barcode item',sku:'SCAN-001',price:100,cost_price:60,gst_rate:0,stock:10});
const replacement=await request('/products',{name:'Replacement',sku:'SCAN-002',price:150,gst_rate:0,stock:3});
const purchase=await request('/shop/purchases',{supplier:'Supplier Test',reference:'P-1',date,amount_paid:20,payment_mode:'UPI',lines:[{product_id:product.id,quantity:2,cost_price:50}]});
let suppliers=await request('/business/suppliers');assert.equal(suppliers[0].balance,80);
await request('/business/supplier-payments',{purchase_id:purchase.id,amount:81,mode:'Cash',date},'POST',400);
await request('/business/supplier-payments',{purchase_id:purchase.id,amount:30,mode:'Cash',date});
assert.equal((await request('/business/suppliers'))[0].balance,50);
await request('/business/expenses',{description:'Transport',amount:10,mode:'Cash',date});
await request('/business/expenses',{description:'Invalid',amount:-1,mode:'Cash',date},'POST',400);
await request('/business/expenses',{description:'Invalid date',amount:1,mode:'Cash',date:'2026-99-99'},'POST',400);
const invoice=await request('/invoices',{customer_id:customer.id,sale_type:'credit',issue_date:date,initial_payment:150,payment_mode:'Cash',lines:[{product_id:product.id,description:'Barcode item',quantity:3,rate:100,gst_rate:0,discount:0}]});
const stock=()=>request('/products').then(rows=>rows.find(p=>p.id===product.id).stock);
assert.equal(await stock(),9);
await request(`/business/invoices/${invoice.id}/partial-return`,{date,mode:'Cash',reason:'Over return',lines:[{index:0,quantity:4}]},'POST',400);assert.equal(await stock(),9);
let ret=await request(`/business/invoices/${invoice.id}/partial-return`,{date,mode:'Cash',reason:'One item returned',lines:[{index:0,quantity:1}]});
assert.equal(ret.return.amount,100);assert.equal(ret.return.refund_amount,0);assert.equal(await stock(),10);
let current=(await request('/invoices')).find(i=>i.id===invoice.id);assert.equal(current.remaining_amount,50);assert.equal(current.paid_amount,150);
await request(`/invoices/${invoice.id}`,{notes:'Cannot edit'},'PUT',409);
await request(`/invoices/${invoice.id}`,undefined,'DELETE',409);
await request(`/invoices/${invoice.id}/payments`,{amount:50,mode:'Cash',payment_date:date});
current=(await request('/invoices')).find(i=>i.id===invoice.id);assert.equal(current.remaining_amount,0);
await request(`/invoices/${invoice.id}/payments`,{amount:1,mode:'Cash',payment_date:date},'POST',400);
ret=await request(`/business/invoices/${invoice.id}/partial-return`,{date,mode:'Cash',reason:'Exchange one item',lines:[{index:0,quantity:1}],exchange:{lines:[{product_id:replacement.id,quantity:1,rate:150}],amount_received:50}});
assert.equal(ret.return.exchange_credit,100);assert.equal(ret.return.refund_amount,0);assert.equal(ret.invoice.total,150);assert.equal(ret.invoice.remaining_amount,0);assert.equal(await stock(),11);
assert.equal((await request('/products')).find(p=>p.id===replacement.id).stock,2);
ret=await request(`/business/invoices/${invoice.id}/partial-return`,{date,mode:'Cash',reason:'Final return',lines:[{index:0,quantity:1}]});assert.equal(ret.return.refund_amount,100);assert.equal(await stock(),12);
await request(`/business/invoices/${invoice.id}/partial-return`,{date,mode:'Cash',reason:'Duplicate',lines:[{index:0,quantity:1}]},'POST',409);
const emiPayment=await request('/payments',{emi_id:'test-emi',payment_number:1,amount:25,payment_date:'2026-01-01',status:'Remaining'});
await request(`/payments/${emiPayment.id}`,{status:'Done',mode:'UPI',payment_date:'2026-01-01'},'PUT',200);
const cashbook=await request(`/business/reconciliation?date=${date}`);const cash=cashbook.summary.find(r=>r.mode==='Cash');const upi=cashbook.summary.find(r=>r.mode==='UPI');
assert.equal(cash.incoming,250);assert.equal(cash.outgoing,140);assert.equal(cash.expected,110);assert.equal(upi.incoming,25);assert.equal(upi.outgoing,20);
await request('/business/reconciliation',{date,mode:'Cash',opening:10,actual:115,notes:'Counted'});assert.equal((await request(`/business/reconciliation?date=${date}`)).summary.find(r=>r.mode==='Cash').difference,-5);
const queue=await request('/business/reminder-queue');assert.ok(!queue.some(r=>r.target_id===invoice.id));
const unpaid=await request('/invoices',{customer_id:customer.id,sale_type:'credit',lines:[{description:'Service',quantity:1,rate:25,gst_rate:0,discount:0}],due_date:date});
await request('/business/reminder-log',{kind:'invoice',target_id:unpaid.id,outcome:'Called',date,notes:'Will pay tomorrow'});
assert.equal((await request('/business/reminder-queue')).find(r=>r.target_id===unpaid.id).last_contact.outcome,'Called');
const snapshot=await request('/sync/snapshot',{});await request('/business/expenses',{description:'Later expense',amount:3,mode:'Cash',date});
const preview=await request(`/sync/history/${snapshot.id}/preview`);assert.equal(preview.collections.find(c=>c.name==='expenses').removed,1);assert.equal((await request('/business/expenses')).length,2);
const exported=await request(`/sync/history/${snapshot.id}/download`);assert.equal(Object.keys(exported.expenses).length,1);assert.ok((await request('/sync/history')).some(s=>s.id===snapshot.id));
// A failed exchange must not alter stock, invoice balances or create records.
const failBill=await request('/invoices',{customer_id:customer.id,sale_type:'credit',initial_payment:100,lines:[{product_id:product.id,description:'Item',quantity:1,rate:100,gst_rate:0,discount:0}]});
const before=await stock();const beforeReturns=(await request('/sales-returns')).length;
await request(`/business/invoices/${failBill.id}/partial-return`,{date,mode:'Cash',reason:'Invalid exchange',lines:[{index:0,quantity:1}],exchange:{lines:[{product_id:replacement.id,quantity:99,rate:150}],amount_received:0}},'POST',400);
assert.equal(await stock(),before);assert.equal((await request('/sales-returns')).length,beforeReturns);
assert.equal((await request('/invoices')).find(i=>i.id===failBill.id).remaining_amount,0);
// GST and bill-discount rounding reconciles on the last returned quantity.
const taxed=await request('/invoices',{customer_id:customer.id,sale_type:'credit',discount:1,initial_payment:0,lines:[{description:'Taxed',quantity:3,rate:10,gst_rate:18,price_includes_gst:false,discount:0}]});let credits=0;
assert.equal(taxed.total,34.22);assert.equal(taxed.tax_total,5.22);assert.equal(taxed.lines[0].gst_rate,18);
for(const language of ['en','gu']){const printed=await (await fetch(`${base}/invoices/${taxed.id}/print?language=${language}`)).text();// GST shows either inline ("GST 18%") or, on tax invoices, in the rate/amount columns.
assert.ok(printed.includes('GST 18%')||printed.includes('<td>18.00</td><td>5.22</td>'));assert.ok(printed.includes('5.22'));}
const estimate=await request('/estimates',{lines:[{description:'No GST estimate',quantity:2,rate:100,gst_rate:18,price_includes_gst:false,discount:10}]});assert.equal(estimate.total,224.2);assert.equal(estimate.tax_total,34.2);
const converted=await request(`/estimates/${estimate.id}/convert`,{});assert.equal(converted.total,224.2);assert.equal(converted.remaining_amount,224.2);
for(let i=0;i<3;i++)credits+=(await request(`/business/invoices/${taxed.id}/partial-return`,{date,mode:'Cash',reason:'Rounding return',lines:[{index:0,quantity:1}]})).return.amount;
assert.equal(Math.round(credits*100),Math.round(taxed.total*100));
console.log('PASS: expenses, supplier balances/overpayment checks, actual-date reconciliation, partial returns, exchanges, stock rollback, refunds, net balance collection, rounding, reminders, snapshot previews and downloads.');
}finally{server.close();}
