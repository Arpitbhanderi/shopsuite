import assert from 'node:assert/strict';
import { dispatch } from '../frontend/src/firebase/business-engine.js';
const store={};
const stage={store,sequences:{},load:async()=>{},loadDoc:async()=>{},query:async(name,field,value)=>Object.values(store[name] || {}).filter(row=>row[field]===value)};
const staff={role:'owner'};
async function call(method,url,body={}){const reply=await dispatch(method,url,body,stage,staff);assert.ok(reply.status<400,JSON.stringify(reply));return reply.data;}
const customer=await call('POST','/customers',{name:'Browser Customer',mobile:'1234567890',city:'Demo Town',address:'Main street',pin_code:'000000'});
const product=await call('POST','/products',{name:'Browser Product',price:118,stock:10,gst_rate:18,price_includes_gst:true});
const bill=await call('POST','/invoices',{customer_id:customer.id,lines:[{product_id:product.id,description:product.name,quantity:1,rate:118,gst_rate:18,price_includes_gst:true}]});
assert.equal(bill.total,118);assert.equal(bill.tax_total,18);assert.equal(bill.customer_city,'Demo Town');
const plan=await call('POST','/emis',{customer_id:customer.id,product_name:product.name,emi_amount:59,total_emis:2});assert.equal(plan.city,'Demo Town');
const csv=await call('GET','/reports/export?type=invoices');assert.ok(csv.includes('"gst_amount"'));assert.ok(csv.includes('000000'));
const print=await call('GET',`/invoices/${bill.id}/print?language=en&color=bw`);assert.ok(print.includes('class="monochrome"'));assert.ok(!print.includes('class="signing-box"'));
console.log('Firebase browser engine passed customer fields, installment location, inclusive GST, detailed export and monochrome printing.');

const financed=await call('POST','/invoices',{customer_id:customer.id,sale_type:'installment',installment_count:2,installment_start_date:'2026-01-31',initial_payment:18,lines:[{product_id:product.id,description:product.name,quantity:1,rate:118,gst_rate:18}]});
assert.ok(financed.installment_plan_id);const payments=await call('GET',`/payments/emi/${financed.installment_plan_id}`);await call('PUT',`/payments/${payments[0].id}`,{status:'Done',mode:'Cash'});assert.equal((await call('GET','/invoices')).find(i=>i.id===financed.id).remaining_amount,50);console.log('Firebase linked installment creation and invoice payment update passed.');

const schedulePrint=await call('GET',`/invoices/${financed.id}/print?language=en&color=bw`);for(const text of ['class="installment-summary"','Number of EMIs','Monthly EMI','EMI finish date','31/01/2026','28/02/2026'])assert.ok(schedulePrint.includes(text),text);
const activeKhata=(await call('GET','/shop/credit-accounts')).find(c=>c.id===customer.id);assert.ok(!activeKhata.invoices.some(i=>i.id===financed.id));assert.ok(!activeKhata.payments.some(p=>p.invoice_id===financed.id));
const savedReceipts=(await call('GET',`/invoices/${financed.id}/payments`)).length;
await call('DELETE',`/emis/${financed.installment_plan_id}`);
const detached=(await call('GET','/invoices')).find(i=>i.id===financed.id);assert.equal(detached.sale_type,'credit');assert.equal(detached.remaining_amount,50);assert.equal(detached.installment_plan_id,'');assert.equal((await call('GET',`/invoices/${financed.id}/payments`)).length,savedReceipts);assert.equal((await call('GET',`/payments/emi/${financed.installment_plan_id}`)).length,0);
const toDelete=await call('POST','/invoices',{customer_id:customer.id,sale_type:'installment',installment_count:2,installment_start_date:'2026-01-20',installment_day:10,installment_file_charge:12,installment_subscription_id:'SUB',installment_plan_reference:'PLAN',lines:[{product_id:product.id,description:product.name,quantity:1,rate:118,gst_rate:18}]});assert.equal(toDelete.total,130);const feePrint=await call('GET',`/invoices/${toDelete.id}/print?language=en`);assert.ok(!feePrint.includes('Shop Installments'));assert.ok(!feePrint.match(/<tbody>([\s\S]*?)<\/tbody>/)[1].includes('Installment file charge'));assert.ok(feePrint.includes('File charge'));
const planDetails=(await call('GET','/emis')).find(p=>p.id===toDelete.installment_plan_id);assert.equal(planDetails.file_charge,12);assert.equal(planDetails.subscription_id,'SUB');assert.equal(planDetails.plan_id,'PLAN');
const stockBefore=(await call('GET','/products')).find(p=>p.id===product.id).stock;
await call('DELETE',`/invoices/${toDelete.id}`);assert.equal((await call('GET','/products')).find(p=>p.id===product.id).stock,stockBefore+1);assert.ok(!(await call('GET','/emis')).some(p=>p.id===toDelete.installment_plan_id));assert.equal((await call('GET',`/payments/emi/${toDelete.installment_plan_id}`)).length,0);
console.log('Firebase full invoice plan details, file charges, payment dates, plan unlink and invoice cascade deletion passed.');
