const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.EMI_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-receipts-'));
process.env.AUTH_REQUIRED='0';
app.setPath('userData',path.join(process.env.EMI_DATA_DIR,'profile'));
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 let server,win;
 try {
  const api=(await import('../backend/dist/app.js')).default;
  server=api.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base=`http://127.0.0.1:${server.address().port}/api`;
  async function request(url,body,method=body?'POST':'GET',status=body?201:200){const r=await fetch(base+url,{method,headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});assert.equal(r.status,status,await r.clone().text());return r.headers.get('content-type').includes('json')?r.json():r.text();}
  const customer=await request('/customers',{name:'Receipt <script>alert(1)</script>',mobile:'9876543210',address:'Main road'});
  const invoice=await request('/invoices',{customer_id:customer.id,sale_type:'installment',initial_payment:200,installment_count:3,installment_start_date:'2026-01-04',installment_day:4,lines:[{description:'Television & speaker',quantity:1,rate:1100,gst_rate:0}]});
  const payments=await request(`/payments/emi/${invoice.installment_plan_id}`);assert.equal(payments.length,3);
  const first=payments[0],second=payments[1];
  await request(`/payments/${first.id}/print`,undefined,'GET',409);
  await request('/payments/missing/print',undefined,'GET',404);
  const paid=await request(`/payments/${first.id}`,{status:'Done',payment_date:first.payment_date,mode:'UPI',reference_id:'TXN-123'},'PUT',200);
  assert.equal(paid.receipt.balance,600);assert.equal(paid.receipt.mode,'UPI');assert.ok(paid.receipt.received);
  const original=await request(`/payments/${first.id}/print`);
  assert.ok(original.includes('Receipt &lt;script&gt;'));assert.ok(!original.includes('<script>alert(1)'));
  assert.ok(original.includes('TXN-123'));assert.ok(original.includes('₹300.00'));assert.ok(original.includes('₹600.00'));
  await request(`/payments/${second.id}`,{status:'Done',payment_date:second.payment_date,mode:'Cash'},'PUT',200);
  assert.equal(await request(`/payments/${first.id}/print`),original,'Receipt must stay unchanged after later payments');
  const {addDoc}=await import('../backend/dist/db/localdb.js');
  await addDoc('payments',{...first,id:'legacy-paid',status:'Done',received_at:null});
  const legacy=await request('/payments/legacy-paid/print');assert.ok(legacy.includes('Not recorded'));assert.ok(legacy.includes('Current remaining balance'));
  win=new BrowserWindow({show:false,width:780,height:1000,webPreferences:{offscreen:true}});
  const out=path.join(__dirname,'../.test-data/payment-receipts');fs.mkdirSync(out,{recursive:true});
  for(const paper of ['A5','A4']){
   await win.loadURL(`${base}/payments/${first.id}/print?paper=${paper}`);
   const state=await win.webContents.executeJavaScript(`({ready:window.printReady,text:document.body.innerText,width:document.documentElement.scrollWidth,viewport:innerWidth})`);
   assert.equal(state.ready,true);assert.ok(state.text.includes('EMI payment receipt'));assert.ok(state.width<=state.viewport);
   const pdf=await win.webContents.printToPDF({preferCSSPageSize:true,printBackground:true});assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,1);
   fs.writeFileSync(path.join(out,`${paper}.pdf`),pdf);fs.writeFileSync(path.join(out,`${paper}.png`),(await win.webContents.capturePage()).toPNG());
  }
  await request(`/payments/${first.id}`,{status:'Remaining',payment_date:first.payment_date,mode:''},'PUT',200);
  await request(`/payments/${first.id}/print`,undefined,'GET',409);
  const again=await request(`/payments/${first.id}`,{status:'Done',payment_date:first.payment_date,mode:'Cash'},'PUT',200);
  assert.equal(again.receipt.number,paid.receipt.number);assert.equal(again.receipt.balance,300);
  // Run the same payment and receipt routes through the Firebase browser engine.
  const {dispatch}=await import('../frontend/src/firebase/business-engine.js');
  const store={customers:{[customer.id]:customer},emis:{[invoice.installment_plan_id]:{id:invoice.installment_plan_id,customer_id:customer.id,product_name:'TV',total_emis:3,subscription_status:'Ongoing'}},payments:Object.fromEntries(payments.map(p=>[p.id,p]))};
  const stage={store,load:async()=>{},loadDoc:async()=>{},query:async()=>[],sequences:{}};
  // Use a standalone EMI here; invoice-linked transaction coverage is above.
  delete store.payments[first.id].invoice_id;delete store.payments[second.id].invoice_id;
  let reply=await dispatch('PUT',`/payments/${first.id}`,{status:'Done',mode:'UPI',payment_date:first.payment_date},stage,{role:'owner'});
  assert.equal(reply.status,200);assert.ok(reply.data.receipt.number);
  reply=await dispatch('GET',`/payments/${first.id}/print`,{},stage,{role:'owner'});assert.equal(reply.status,200);assert.ok(reply.data.includes('EMI payment receipt'));
  await win.loadURL(base.replace(/\/api$/,''));
  const js=code=>win.webContents.executeJavaScript(code,true);
  const waitFor=expression=>js(`new Promise((resolve,reject)=>{const end=Date.now()+10000;const tick=()=>{if(${expression})return resolve(true);if(Date.now()>end)return reject(Error('UI timeout'));setTimeout(tick,50);};tick();})`);
  await waitFor(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Installment payments')`);
  await js(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Installment payments').click()`);
  await waitFor(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Receipt')`);
  await js(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Receipt').click()`);
  await waitFor(`document.querySelector('iframe')?.contentWindow?.printReady && [...document.querySelectorAll('button')].some(b=>b.textContent==='Save as PDF'&&!b.disabled)`);
  assert.equal(await js(`document.querySelector('[role=dialog]').getAttribute('aria-label')`),'EMI payment receipt');
  fs.writeFileSync(path.join(out,'preview-ui.png'),(await win.webContents.capturePage()).toPNG());
  console.log('PASS: paid-only access, saved receipt snapshot, stable number, actual receipt date, legacy dates, escaped content, undo/re-pay, invoice balance, Firebase engine, and single-page A4/A5 PDF rendering.');
  win.destroy();server.close();app.exit(0);
 }catch(error){console.error(error);win?.destroy();server?.close();app.exit(1);}
});
