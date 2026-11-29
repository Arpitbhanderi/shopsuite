import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';import os from 'node:os';import path from 'node:path';
process.env.EMI_DATA_DIR=mkdtempSync(path.join(os.tmpdir(),'shopsuite-archive-'));
const {default:app}=await import('../backend/dist/app.js');const {dispatch}=await import('../frontend/src/firebase/business-engine.js');
const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}/api`;
try{for(const engine of ['server','browser']){
const stage={store:{},sequences:{},load:async()=>{},loadDoc:async()=>{},query:async()=>[]};
const call=async(method,url,body)=>{if(engine==='browser')return dispatch(method,url,body,stage,{role:'owner'});const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():await r.text()};};
const product=(await call('POST','/products',{name:'Archived TV',price:100,stock:4})).data;const customer=(await call('POST','/customers',{name:'Archive customer',mobile:'9999999911'})).data;
const bill=(await call('POST','/invoices',{customer_id:customer.id,sale_type:'credit',initial_payment:25,lines:[{description:product.name,product_id:product.id,quantity:1,rate:100}]})).data;
assert.equal((await call('DELETE',`/invoices/${bill.id}`)).status,200);
assert.ok(!(await call('GET','/invoices')).data.some(i=>i.id===bill.id));const archive=(await call('GET','/invoices?include_deleted=1')).data.find(i=>i.id===bill.id);assert.ok(archive.deleted_at);assert.equal(archive.lines[0].description,'Archived TV');
const before=JSON.stringify([(await call('GET','/products')).data,(await call('GET','/shop/credit-accounts')).data,(await call('GET',`/invoices/${bill.id}/payments`)).data]);
const print=await call('GET',`/invoices/${bill.id}/print?language=en`);assert.equal(print.status,200);assert.ok(print.data.includes('DELETED INVOICE (ARCHIVE)'));assert.ok(print.data.includes('Archived TV'));assert.ok(print.data.includes(bill.number));
assert.equal((await call('POST',`/invoices/${bill.id}/payments`,{amount:1})).status,404);assert.equal((await call('PUT',`/invoices/${bill.id}`,{notes:'changed'})).status,404);
assert.equal(JSON.stringify([(await call('GET','/products')).data,(await call('GET','/shop/credit-accounts')).data,(await call('GET',`/invoices/${bill.id}/payments`)).data]),before);
console.log('PASS',engine,'deleted invoices can be listed and printed; default lists, stock, balances, receipts and write protections remain correct.');
}}finally{server.close();}
