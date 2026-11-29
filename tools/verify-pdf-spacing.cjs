const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8089';process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9098';
const project='your-firebase-project',owner=require('../frontend/src/firebase/owner.json');
const {initializeApp}=require('firebase-admin/app'),{getAuth}=require('firebase-admin/auth'),{getFirestore}=require('firebase-admin/firestore');initializeApp({projectId:project});
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-action-menus-')));app.disableHardwareAcceleration();const windows=[];
async function run(){
 assert.ok((await fetch(`http://127.0.0.1:8089/emulator/v1/projects/${project}/databases/(default)/documents`,{method:'DELETE'})).ok);
 const auth=getAuth(),db=getFirestore();for(const user of (await auth.listUsers()).users)await auth.deleteUser(user.uid);
 for(const [id,email,role,name] of [[owner.uid,'menu-owner@test.example','owner','Owner'],['menu-cashier','menu-cashier@test.example','cashier','Cashier']]){await auth.createUser({uid:id,email,password:'Menus-Test-12345'});await db.doc('_spark_staff/'+id).set({id,email,role,name,active:true,version:1});}
 await db.doc('_sms_gateway/config').set({device_id:'emulator-only',generation:'emulator-only',label:'Test phone',enabled:true,owner_id:owner.uid,daily_limit:50,health:'Test',last_seen:new Date(),updated_at:new Date()});
 await db.doc('_spark_shop/main').set({revision:0,updated_at:new Date().toISOString(),sequences:{}});
 const js=async(win,code)=>{try{return await win.webContents.executeJavaScript(code,true)}catch(e){throw Error(code.slice(0,350)+' :: '+e.message)}};
 const wait=(win,test)=>js(win,`new Promise((resolve,reject)=>{const end=Date.now()+20000;const tick=()=>{if(${test})return resolve();if(Date.now()>end)return reject(Error('Timeout: '+${JSON.stringify(test)}));setTimeout(tick,50)};tick()})`);
 const call=(win,method,url,data={})=>js(win,`window.testAPI.request({method:${JSON.stringify(method)},url:${JSON.stringify(url)},data:${JSON.stringify(data)}}).then(r=>({status:r.status,data:r.data})).catch(e=>({status:e.response?.status,error:e.response?.data?.error}))`);
 async function create(partition,email){const w=new BrowserWindow({show:false,width:1400,height:1000,webPreferences:{partition}});windows.push(w);await w.loadURL('http://localhost:3000');await js(w,`import('/src/services/api.ts').then(m=>{window.testAPI=m.default})`);assert.equal((await call(w,'post','/access/login',{email,password:'Menus-Test-12345'})).status,200);await w.reload();await js(w,`import('/src/services/api.ts').then(m=>{window.testAPI=m.default})`);await wait(w,`[...document.querySelectorAll('button')].some(b=>b.textContent==='Sales & invoices')`);return w;}
 const click=(win,label)=>js(win,`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`);
 const nav=async(win,label)=>{console.log('Checking '+label);await click(win,label);};
 const open=async(win,label)=>{await wait(win,`[...document.querySelectorAll('.record-action-trigger')].some(b=>b.getAttribute('aria-label')===${JSON.stringify('Actions for '+label)})`);await js(win,`[...document.querySelectorAll('.record-action-trigger')].find(b=>b.getAttribute('aria-label')===${JSON.stringify('Actions for '+label)}).click()`);await wait(win,`document.querySelector('[role=menu]')`);};
 const item=(win,label)=>js(win,`[...document.querySelectorAll('[role=menu] button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`);
 const close=async win=>{await js(win,`document.querySelector('[aria-label="Close dialog"]').click()`);await wait(win,`!document.querySelector('.shop-modal[role=dialog]')`);};
 const w=await create('owner','menu-owner@test.example');

 const out=path.join(__dirname,'../.test-data/pdf-spacing');fs.mkdirSync(out,{recursive:true});
 const customer=(await call(w,'post','/customers',{name:'Invoice layout customer',mobile:'9876543210',address:'Main road, near the bus station',city:'Demo Town'})).data;
 const simple=(await call(w,'post','/invoices',{customer_id:customer.id,sale_type:'cash',show_gst_details:false,lines:[{description:'32 inch smart television',quantity:1,rate:9000,gst_rate:0,warranty_months:12}]})).data;
 const gst=(await call(w,'post','/invoices',{customer_id:customer.id,sale_type:'installment',gst_type:'cgst_sgst',show_gst_details:true,initial_payment:5000,installment_file_charge:2000,installment_count:6,installment_start_date:'2026-11-04',installment_day:4,lines:[{description:'32 inch smart television',model_number:'TV-32',serial_number:'SV-100',hsn_code:'8528',quantity:1,rate:9000,gst_rate:18,warranty_months:12}]})).data;
 const quote=(await call(w,'post','/estimates',{customer_id:customer.id,show_gst_details:false,lines:Array.from({length:12},(_,i)=>({description:'Appliance '+(i+1),details:'Installation and manufacturer warranty included. Model details and accessories supplied with the appliance.',quantity:1,rate:1000+i*50,gst_rate:0}))})).data;
 const many=(await call(w,'post','/invoices',{customer_id:customer.id,sale_type:'cash',show_gst_details:true,gst_type:'cgst_sgst',lines:Array.from({length:60},(_,i)=>({description:'Electrical item '+(i+1),details:'Product details and warranty included.',model_number:'M-'+(i+1),quantity:1,rate:100+i*5,gst_rate:18,hsn_code:'9405'}))})).data;
 const payment=(await call(w,'get','/payments/emi/'+gst.installment_plan_id)).data[0];assert.equal((await call(w,'put','/payments/'+payment.id,{status:'Done',mode:'Cash',payment_date:payment.payment_date})).status,200);
 const cases=[['simple','invoices',simple.id,'A5','en'],['gst','invoices',gst.id,'A5','en'],['gst-a4','invoices',gst.id,'A4','en'],['quote','estimates',quote.id,'A5','en'],['quote-a4','estimates',quote.id,'A4','en'],['many','invoices',many.id,'A5','en'],['many-a4','invoices',many.id,'A4','en'],['receipt','payments',payment.id,'A5','en'],['receipt-a4','payments',payment.id,'A4','en'],['gujarati','invoices',gst.id,'A5','gu']];
 const results=[];
 for(const [name,kind,id,paper,language] of cases){
  const response=await call(w,'get','/'+kind+'/'+id+'/print?paper='+paper+'&language='+language+'&color=color');assert.equal(response.status,200);
  await js(w,'(()=>{document.getElementById("spacing-frame")?.remove();const f=document.createElement("iframe");f.id="spacing-frame";f.style="position:fixed;top:0;left:0;width:1000px;height:1200px;border:0;z-index:99999;background:white";document.body.append(f);f.srcdoc='+JSON.stringify(response.data)+';})()');
  await wait(w,'document.getElementById("spacing-frame").contentWindow.printReady');
  const layout=await js(w,'(()=>{const d=document.getElementById("spacing-frame").contentDocument;return {pages:d.querySelectorAll(".page").length,rows:[...d.querySelectorAll(".page tbody")].reduce((n,b)=>n+b.rows.length,0),hasQr:!!d.querySelector(".qr-box img"),text:d.body.innerText}})()');
  const base64=await js(w,'import("/src/services/documentPdf.ts").then(async m=>{const bytes=await m.documentPdf(document.getElementById("spacing-frame"),'+JSON.stringify(paper)+');let binary="";for(let o=0;o<bytes.length;o+=32768)binary+=String.fromCharCode(...bytes.subarray(o,o+32768));return btoa(binary);})');
  const bytes=Buffer.from(base64,'base64');assert.equal(bytes.subarray(0,5).toString(),'%PDF-');assert.equal((bytes.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,layout.pages);assert.ok(bytes.length<1200000,'Shared PDF exceeds link storage limit ('+name+': '+bytes.length+' bytes, '+layout.pages+' pages)');fs.writeFileSync(path.join(out,name+'.pdf'),bytes);
  if(name==='many'||name==='many-a4'){assert.equal(layout.rows,60);assert.ok(layout.pages>1);}
  if(name==='gst'){
   const frozen=await js(w,'(()=>{const d=document.getElementById("spacing-frame").contentDocument.documentElement.cloneNode(true);d.querySelectorAll("script").forEach(s=>s.remove());return "<!doctype html>"+d.outerHTML})()');
   const native=new BrowserWindow({show:false});windows.push(native);await native.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(frozen));await native.webContents.executeJavaScript('document.fonts.ready');fs.writeFileSync(path.join(out,'native-gst.pdf'),await native.webContents.printToPDF({preferCSSPageSize:true,printBackground:true}));native.destroy();
  }
  results.push({name,paper,pages:layout.pages,bytes:bytes.length,kind});console.log(name+': '+layout.pages+' page(s), '+bytes.length+' bytes');
 }

 for(const name of ['gst','receipt']){
  const kind=name==='receipt'?'payments':'invoices';const response=await call(w,'post','/document-shares',{pdf:fs.readFileSync(path.join(out,name+'.pdf')).toString('base64'),kind,record_id:name==='receipt'?payment.id:gst.id,title:name,file_name:name+'.pdf'});assert.equal(response.status,200);
  const viewer=new BrowserWindow({show:false,width:700,height:1000,webPreferences:{partition:'public-'+name}});windows.push(viewer);await viewer.loadURL(response.data.url);await wait(viewer,'document.querySelector("#preview canvas[data-ready=true]")');assert.ok(await js(viewer,'document.querySelector("#preview canvas").width>0'));viewer.destroy();
 }
 fs.writeFileSync(path.join(out,'outputs.json'),JSON.stringify(results,null,2));
 assert.equal((await db.collection('_sms_messages').get()).size,0);
 console.log('PASS: shared PDF generation for A5/A4 invoices, GST, estimates, multi-page documents, EMI receipts and Gujarati; page counts, all 60 line items, storage size and zero SMS sends.');
}
app.whenReady().then(run).catch(async e=>{console.error(e);for(const w of windows){if(w.isDestroyed())continue;console.log(await w.webContents.executeJavaScript('document.body.innerText'));}process.exitCode=1;}).finally(()=>{windows.forEach(w=>{if(!w.isDestroyed())w.destroy()});app.exit(process.exitCode||0);});
