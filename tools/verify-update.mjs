import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.EMI_DATA_DIR=mkdtempSync(path.join(os.tmpdir(),'shopsuite-update-'));
const {default:app}=await import('../backend/dist/app.js');
const {addDoc}=await import('../backend/dist/db/localdb.js');
const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
const base=`http://127.0.0.1:${server.address().port}/api`;
async function request(route,body,method=body?'POST':'GET',status=body?201:200){const response=await fetch(base+route,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const data=await response.json();assert.equal(response.status,status,JSON.stringify(data));return data;}
try{
  const customer=await request('/customers',{name:'Customer, "Test"',mobile:'9876543210',city:'Demo Town',pin_code:'000000',address:'Main road',gstin:'24TEST1234A1Z1'});
  await addDoc('emis',{id:'legacy-plan',customer_id:customer.id,product_name:'Legacy device',city:'',created_at:new Date()});
  assert.equal((await request('/emis')).find(e=>e.id==='legacy-plan').city,'Demo Town');
  assert.equal((await request('/emis/legacy-plan')).city,'Demo Town');
  const plan=await request('/emis',{customer_id:customer.id,product_name:'Device',emi_amount:100,total_emis:2,emi_start_date:'2026-10-03'});
  assert.equal(plan.city,'Demo Town');
  await request(`/customers/${customer.id}`,{...customer,city:'Changed village'},'PUT',200);
  assert.equal((await request(`/emis/customer/${customer.id}`)).find(e=>e.id===plan.id).city,'Changed village');
  const product=await request('/products',{name:'Inclusive item',sku:'8901234567890',price:118,gst_rate:18,price_includes_gst:true,stock:10,hsn_code:'8536'});
  assert.equal(product.price_includes_gst,true);
  const inclusive={product_id:product.id,description:product.name,quantity:2,rate:118,discount:0,gst_rate:18,price_includes_gst:true};
  const bill=await request('/invoices',{customer_id:customer.id,gst_type:'cgst_sgst',discount:23.6,initial_payment:212.4,lines:[inclusive]});
  assert.equal(bill.total,212.4);assert.equal(bill.tax_total,32.4);assert.equal(bill.taxable_total,180);assert.equal(bill.lines[0].tax_amount,32.4);assert.equal(bill.customer_gstin,customer.gstin);
  const exclusive=await request('/estimates',{customer_id:customer.id,lines:[{...inclusive,quantity:1,rate:100,price_includes_gst:false}]});
  assert.equal(exclusive.total,118);assert.equal(exclusive.tax_total,18);
  const converted=await request(`/estimates/${exclusive.id}/convert`,{});assert.equal(converted.tax_total,18);
  await request('/estimates',{lines:[{...inclusive,gst_rate:-1}]},'POST',400);
  const purchase=await request('/shop/purchases',{supplier:'Supplier',supplier_gstin:'24SUPPLIER123',amount_paid:118,lines:[{product_id:product.id,quantity:1,cost_price:118,gst_rate:18,price_includes_gst:true}]});
  assert.equal(purchase.total,118);assert.equal(purchase.tax_total,18);
  const returned=await request(`/business/invoices/${bill.id}/partial-return`,{reason:'Test return',date:'2026-10-03',mode:'Cash',lines:[{index:0,quantity:1}]});
  assert.equal(returned.return.tax_amount,16.2);
  const exportResponse=await fetch(base+'/reports/export?type=invoices');assert.equal(exportResponse.status,200);const csv=await exportResponse.text();
  for(const text of ['"hsn_code"','"gst_amount"','"cgst"','"customer_pin_code"','000000','8536','32.4','Customer, ""Test""'])assert.ok(csv.includes(text),text);
  const purchaseCSV=await (await fetch(base+'/reports/export?type=purchases')).text();assert.ok(purchaseCSV.includes('24SUPPLIER123'));
  const paymentsCSV=await (await fetch(base+'/reports/export?type=payments')).text();assert.ok(paymentsCSV.includes('Changed village'));assert.ok(!paymentsCSV.includes('[object Object]'));
  const printHTML=await (await fetch(base+`/invoices/${bill.id}/print?paper=A5&language=en&color=bw`)).text();assert.ok(printHTML.includes('class="monochrome"'));assert.ok(!printHTML.includes('class="signing-box"'));assert.ok(!printHTML.includes('footer-approval'));
  console.log('Customer locations, GST inclusive/exclusive, discounts, conversion, purchases, return tax and CSV exports passed.');
}finally{server.close();}
