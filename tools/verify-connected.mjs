import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
process.env.EMI_DATA_DIR=mkdtempSync(path.join(os.tmpdir(),'shopsuite-connected-'));
process.env.AUTH_REQUIRED='1';process.env.HUB_MODE='1';
const {provisionOwner}=await import('../backend/dist/security/access.js');
await provisionOwner('owner@example.com','Owner-Test-12345');
const {default:app}=await import('../backend/dist/app.js');
let server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
let base=`http://127.0.0.1:${server.address().port}/api`;
async function request(route,body,method='GET',cookie='',id){const r=await fetch(base+route,{method,headers:{'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...(id?{'X-Request-ID':id}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};}
try{
 assert.equal((await request('/customers')).status,401);
 assert.equal((await request('/invoices/missing/print')).status,401);
 assert.equal((await request('/access/login',{email:'owner@example.com',password:'wrong'},'POST')).status,401);
 const owner=await request('/access/login',{email:'owner@example.com',password:'Owner-Test-12345'},'POST');assert.equal(owner.status,200);const ownerCookie=owner.cookie;
 const cashier=await request('/access/staff',{name:'Cashier',email:'cashier@test.example',password:'Cashier-Test-12345',role:'cashier'},'POST',ownerCookie);assert.equal(cashier.status,201);assert.ok(!JSON.stringify(cashier.data).includes('password'));
 const login=await request('/access/login',{email:'cashier@test.example',password:'Cashier-Test-12345'},'POST');const staffCookie=login.cookie;
 assert.equal((await request('/access/staff',undefined,'GET',staffCookie)).status,403);
 assert.equal((await request('/products',{name:'Forbidden',stock:1,price:10},'POST',staffCookie)).status,403);
 assert.equal((await request('/shop/settings',{name:'Changed'},'PUT',staffCookie)).status,403);
 assert.equal((await request('/reports/dashboard-stats',undefined,'GET',staffCookie)).status,403);
 const product=await request('/products',{name:'Last stock',stock:3,price:100},'POST',ownerCookie,randomUUID());assert.equal(product.status,201);
 const body={lines:[{product_id:product.data.id,description:'Last stock',quantity:2,rate:100}],sale_type:'cash'};
 const sales=await Promise.all([request('/invoices',body,'POST',ownerCookie,randomUUID()),request('/invoices',body,'POST',staffCookie,randomUUID())]);assert.deepEqual(sales.map(r=>r.status).sort(),[201,400]);
 const stocks=await request('/products',undefined,'GET',ownerCookie);assert.equal(stocks.data.find(p=>p.id===product.data.id).stock,1);
 const key=randomUUID(), once={lines:[{description:'Service',quantity:1,rate:50}],sale_type:'cash'};
 const duplicates=await Promise.all([request('/invoices',once,'POST',staffCookie,key),request('/invoices',once,'POST',staffCookie,key)]);assert.ok(duplicates.every(r=>r.status===201));assert.equal(duplicates[0].data.id,duplicates[1].data.id);
 assert.equal((await request('/invoices',{...once,discount:1},'POST',staffCookie,key)).status,409);
 assert.equal((await request('/invoices',undefined,'GET',ownerCookie)).data.length,2);
 const revision=(await request('/sync/revision',undefined,'GET',staffCookie)).data.revision;assert.ok(revision);
 const csrf=await fetch(base+'/customers',{method:'POST',headers:{Origin:'https://evil.example',Cookie:ownerCookie,'Content-Type':'application/json'},body:JSON.stringify({name:'Blocked'})});assert.equal(csrf.status,403);
 await request('/access/staff/'+cashier.data.id,{active:false},'PUT',ownerCookie);assert.equal((await request('/customers',undefined,'GET',staffCookie)).status,401);
 // A persistent session remains valid after the server restarts.
 await new Promise(r=>server.close(r));server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));base=`http://127.0.0.1:${server.address().port}/api`;
 assert.equal((await request('/access/me',undefined,'GET',ownerCookie)).status,200);
 const file=readFileSync(path.join(process.env.EMI_DATA_DIR,'access.json'),'utf8');assert.ok(!file.includes('Owner-Test-12345'));assert.ok(!file.includes('Cashier-Test-12345'));assert.ok(!file.includes(ownerCookie.split('=')[1]));
 await request('/access/logout',{},'POST',ownerCookie);assert.equal((await request('/access/me',undefined,'GET',ownerCookie)).status,401);
 console.log('PASS: protected APIs and print, owner/staff access, CSRF, simultaneous stock sales, deduplicated retries, staff revocation, persistent login, and hashed credentials.');
}finally{server.close();}
