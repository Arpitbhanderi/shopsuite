const {app,BrowserWindow}=require('electron');
// Electron's native console can throw synchronously when a launching shell exits.
// Keep this background verifier safe when its output pipes are closed.
global.console=new (require('node:console').Console)({stdout:process.stdout,stderr:process.stderr,ignoreErrors:true});
process.stdout.on('error',()=>{});
process.stderr.on('error',()=>{});
const assert=require('assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
process.env.EMI_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-installment-print-'));
app.setPath('userData',process.env.EMI_DATA_DIR);
app.whenReady().then(async()=>{let server,win;try{
 const api=(await import('../backend/dist/app.js')).default;
 server=api.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const base=`http://127.0.0.1:${server.address().port}/api`;
 const post=async(url,body)=>{const response=await fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await response.json();assert.equal(response.status,201,JSON.stringify(data));return data;};
 const customer=await post('/customers',{name:'Print customer',mobile:'9876543210',address:'Main road',city:'Demo Town'});
 const config={customer_id:customer.id,sale_type:'installment',initial_payment:300,installment_file_charge:100,installment_count:6,installment_start_date:'2026-01-20',installment_day:31,installment_subscription_id:'SUB-123',installment_plan_reference:'PLAN-456',terms:'Please retain this invoice and pay installments on time.'};
 const invoice=await post('/invoices',{...config,lines:[{description:'LED television',model_number:'TV-40',details:'40 inch smart TV',quantity:1,rate:1180,gst_rate:18},{description:'Speaker',model_number:'SP-2',quantity:1,rate:590,gst_rate:18}]});assert.equal(invoice.total,1870);
 win=new BrowserWindow({show:false,width:1000,height:1100,webPreferences:{offscreen:true}});
 const out=path.join(__dirname,'../.test-data/installment-print');fs.mkdirSync(out,{recursive:true});
 const load=async(id,paper,language,color)=>{await win.loadURL(`${base}/invoices/${id}/print?paper=${paper}&language=${language}&color=${color}`);await win.webContents.executeJavaScript("new Promise((resolve,reject)=>{const end=Date.now()+10000;const tick=()=>{if(window.printReady)return resolve();if(Date.now()>end)return reject(Error('Print timeout'));setTimeout(tick,20);};tick();})");};
 for(const paper of ['A4','A5'])for(const language of ['en','gu'])for(const color of ['color','bw']){
  await load(invoice.id,paper,language,color);
  const state=await win.webContents.executeJavaScript(`(()=>{const p=document.querySelector('.page'),section=p.querySelector('.installment-summary'),rows=p.querySelector('.table-section'),payment=p.querySelector('.payment');return {pages:document.querySelectorAll('.page').length,summary:section.innerText,below:section.getBoundingClientRect().top>=rows.getBoundingClientRect().bottom-1,above:section.getBoundingClientRect().bottom<=payment.getBoundingClientRect().top+1,overflow:p.scrollHeight-p.clientHeight,text:p.innerText};})()`);
  assert.equal(state.pages,1,JSON.stringify(state));assert.ok(!state.text.includes('Shop Installments'));assert.ok(!state.text.includes('Installment file charge'));assert.equal(await win.webContents.executeJavaScript("document.querySelectorAll('tbody tr').length"),2);assert.ok(state.below&&state.above&&state.overflow<=2,JSON.stringify(state));
  for(const value of ['100.00','300.00','1570.00','261.66','261.70','31/01/2026','30/06/2026','20/01/2026','SUB-123','PLAN-456'])assert.ok(state.summary.includes(value),value);
  if(language==='en')for(const label of ['File charge','Down payment','Financed amount','Number of EMIs','Monthly EMI','Final EMI','EMI start date','EMI finish date','Plan start date'])assert.ok(state.summary.includes(label),label);
  assert.ok(state.text.includes('GSTIN: 24AAAAA0000A1Z8'));assert.ok(!state.text.includes('GST:'));assert.equal(await win.webContents.executeJavaScript("getComputedStyle(document.querySelector('.installment-summary')).borderTopColor"),color==='bw'?'rgb(0, 0, 0)':'rgb(233, 30, 99)');
  await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  fs.writeFileSync(path.join(out,`${paper}-${language}-${color}.png`),(await win.webContents.capturePage()).toPNG());
  const pdf=await win.webContents.printToPDF({preferCSSPageSize:true,printBackground:true});assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,1);fs.writeFileSync(path.join(out,`${paper}-${language}-${color}.pdf`),pdf);
 }
 // The final page reserves the complete plan summary when items need multiple sheets.
 const long=await post('/invoices',{...config,lines:Array.from({length:65},(_,i)=>({description:'Product '+(i+1),quantity:1,rate:118,gst_rate:18}))});await load(long.id,'A5','en','bw');
 const pages=await win.webContents.executeJavaScript("[...document.querySelectorAll('.page')].map(p=>({rows:p.querySelectorAll('tbody tr').length,summary:getComputedStyle(p.querySelector('.installment-summary')).display,overflow:p.scrollHeight-p.clientHeight}))");assert.ok(pages.length>1);assert.equal(pages.reduce((n,p)=>n+p.rows,0),65);assert.ok(pages.every(p=>p.rows>0&&p.overflow<=2),JSON.stringify(pages));assert.ok(pages.slice(0,-1).every(p=>p.summary==='none'));assert.notEqual(pages.at(-1).summary,'none');
 const ordinary=await post('/invoices',{lines:[{description:'Regular sale',quantity:1,rate:118,gst_rate:18}]});await load(ordinary.id,'A5','en','color');assert.equal(await win.webContents.executeJavaScript("document.querySelector('.installment-summary')"),null);
 console.log('PASS: installment details, actual first/final schedule dates, rounding, one-page A4/A5 English/Gujarati color/BW PDFs, long bill pagination and ordinary bills.');win.destroy();server.close();app.exit(0);
}catch(error){console.error(error);win?.destroy();server?.close();app.exit(1);}});
