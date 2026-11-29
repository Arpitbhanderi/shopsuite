const {app,BrowserWindow}=require('electron');
const {mkdtempSync,writeFileSync,mkdirSync}=require('fs');const os=require('os'),path=require('path'),assert=require('assert/strict');
process.env.EMI_DATA_DIR=mkdtempSync(path.join(os.tmpdir(),'shopsuite-gst-finance-'));app.setPath('userData',process.env.EMI_DATA_DIR);
app.whenReady().then(async()=>{let server;try{
const api=(await import('../backend/dist/app.js')).default;server=api.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base=`http://127.0.0.1:${server.address().port}/api`;
const {dispatch}=await import('../frontend/src/firebase/business-engine.js');const stage={store:{},sequences:{},load:async()=>{},loadDoc:async()=>{},query:async()=>[]};
const win=new BrowserWindow({show:false,width:1000,height:1000,webPreferences:{offscreen:true}});
for(const engine of ['server','browser']){
const call=async(method,url,body)=>{if(engine==='browser')return dispatch(method,url,body,stage,{role:'owner'});const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:r.headers.get('content-type')?.includes('json')?await r.json():await r.text()};};
const customer=(await call('POST','/customers',{name:'Finance test',mobile:'9999999988'})).data;
for(const down of [0,18,118]){
const r=await call('POST','/invoices',{customer_id:customer.id,sale_type:'bajaj',initial_payment:down,lines:[{description:'TV',quantity:1,rate:118,gst_rate:18}]});assert.equal(r.status,201);const bill=r.data;assert.equal(bill.remaining_amount,0);assert.equal(bill.paid_amount,118);assert.equal(bill.down_payment,down);assert.equal(bill.financed_amount,118-down);
const receipts=(await call('GET',`/invoices/${bill.id}/payments`)).data;assert.equal(receipts.reduce((sum,p)=>sum+p.amount,0),118);
assert.ok(!(await call('GET','/shop/credit-accounts')).data.find(c=>c.id===customer.id).invoices.some(i=>i.id===bill.id));
const changed=(await call('PUT',`/invoices/${bill.id}`,{lines:[{description:'TV',quantity:1,rate:236,gst_rate:18}]})).data;assert.equal(changed.remaining_amount,0);assert.equal(changed.down_payment,down);assert.equal(changed.financed_amount,236-down);assert.equal((await call('GET',`/invoices/${bill.id}/payments`)).data.reduce((sum,p)=>sum+p.amount,0),236);
}
for(const split of ['igst','cgst_sgst'])for(const count of [2,35]){
const created=(await call('POST','/invoices',{gst_type:split,lines:Array.from({length:count},(_,i)=>({description:i===0?'Bosch All-in-One Metal Hand Tool Kit':'Taparia Universal Tool Kit',hsn_code:'8302',quantity:1,rate:i===0?2535:1270,gst_rate:18,price_includes_gst:false}))})).data;
for(const paper of ['A4','A5']){
const html=(await call('GET',`/invoices/${created.id}/print?paper=${paper}&language=en`)).data;assert.ok(html.includes('Taxable Value'));assert.ok(html.includes('HSN / SAC'));assert.ok(!html.includes('{{'));assert.ok(html.includes(split==='igst'?'<th colspan="2">IGST':'<th colspan="2">CGST'));
await win.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{let n=0;const check=()=>{if(window.printReady)resolve();else if(n++>200)reject(Error('timeout'));else setTimeout(check,20);};check();})`);
const metrics=await win.webContents.executeJavaScript(`(()=>({rows:document.querySelectorAll('tbody tr').length,footers:[...document.querySelectorAll('tfoot')].filter(f=>getComputedStyle(f).display!=='none').length,overflow:[...document.querySelectorAll('table')].some(t=>t.scrollWidth>t.parentElement.clientWidth+2),fits:[...document.querySelectorAll('.page')].every(p=>p.scrollHeight<=p.clientHeight+2)}))()`);assert.equal(metrics.rows,count);assert.equal(metrics.footers,1);assert.equal(metrics.overflow,false,JSON.stringify({engine,split,count,paper,metrics}));assert.ok(metrics.fits,JSON.stringify(metrics));
if(engine==='server'&&split==='igst'&&count===2&&paper==='A4'){mkdirSync('.test-data',{recursive:true});writeFileSync('.test-data/gst-finance-preview.png',(await win.webContents.capturePage()).toPNG());}
}
}
console.log('PASS',engine,'instant Bajaj settlement, down payments, edits, receipts, no credit; IGST/CGST+SGST A4/A5 pagination and width.');
}
win.destroy();server.close();app.exit(0);
}catch(e){console.error(e);server?.close();app.exit(1);}});
