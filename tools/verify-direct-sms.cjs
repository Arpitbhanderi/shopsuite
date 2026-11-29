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
 const customer=(await call(w,'post','/customers',{name:'Menu Customer',mobile:'9876543210',address:'Demo Town'})).data;
 const product=(await call(w,'post','/products',{name:'Menu product',price:9000,stock:3})).data;
 const invoice=(await call(w,'post','/invoices',{customer_id:customer.id,sale_type:'cash',lines:[{description:'Television',quantity:1,rate:9000,gst_rate:0}]})).data;
 const credit=(await call(w,'post','/invoices',{customer_id:customer.id,sale_type:'credit',initial_payment:0,lines:[{description:'Refrigerator',quantity:1,rate:12000,gst_rate:0}]})).data;
 const installment=(await call(w,'post','/invoices',{customer_id:customer.id,sale_type:'installment',initial_payment:300,installment_count:3,installment_day:4,installment_start_date:'2026-11-04',lines:[{description:'Installment television',quantity:1,rate:1200,gst_rate:0}]})).data;
 const quote=(await call(w,'post','/estimates',{customer_id:customer.id,lines:[{description:'Quotation item',quantity:1,rate:500,gst_rate:0}]})).data;

 const count=async()=> (await db.collection('_sms_messages').get()).size;
 async function sent(action){const before=await count();await action();await wait(w,"document.querySelector('.sms-toast')?.textContent==='SMS queued for sending.'");assert.equal(await count(),before+1);assert.equal(await js(w,"Boolean(document.querySelector('.shop-modal'))"),false);return (await db.collection('_sms_messages').get()).docs.map(d=>d.data()).find(d=>d.text.includes('/document.html#'));}
 await nav(w,'Sales & invoices');await sent(async()=>{await open(w,invoice.number);await item(w,'Send SMS');});
 const saved=(await call(w,'get','/sms/templates')).data.find(t=>t.id==='invoice');
 const body=await js(w,"import('/src/services/messageTemplates.ts').then(m=>m.defaultTemplateBody('invoice'))");
 assert.equal((await call(w,'put','/sms/templates/invoice',{body:body+'\nThank you for choosing us.',expected_version:saved?.version || 0})).status,200);
 await sent(async()=>{await open(w,invoice.number);await item(w,'Send SMS');});assert.ok((await db.collection('_sms_messages').get()).docs.some(d=>d.data().text.includes('Thank you for choosing us.')));
 const before=await count();await js(w,"import('/src/services/sendSms.ts').then(m=>Promise.all([m.sendCustomerSms({phone:'9876543210',text:'Duplicate guard test'}),m.sendCustomerSms({phone:'9876543210',text:'Duplicate guard test'})])).then(()=>undefined)");assert.equal(await count(),before+1);
 await open(w,invoice.number);await item(w,'Send PDF link');await wait(w,"document.querySelector('.sms-toast')?.textContent==='SMS queued for sending.'");assert.equal(await js(w,"Boolean(document.querySelector('.shop-modal'))"),false);
 assert.ok((await db.collection('_sms_messages').get()).docs.some(d=>d.data().text.includes('/document.html#')));
 async function pdf(kind,id,number){const before=await count();await js(w,'window.dispatchEvent(new CustomEvent("shopsuite-share-document",{detail:'+JSON.stringify({kind,id,number,message:{customer_id:customer.id,customer_name:customer.name,phone:customer.mobile,template:kind==='payments'?'emiReceipt':'quotation',fields:{invoice:number,total:'1200',paid:'300',balance:'600',installment:'1 of 3',due:'04 Nov 2026'}}})+'}))');await wait(w,"document.querySelector('.sms-toast')?.textContent==='SMS queued for sending.'");assert.equal(await count(),before+1);assert.equal(await js(w,"Boolean(document.querySelector('.shop-modal'))"),false);}
 const payments=(await call(w,'get','/payments/emi/'+installment.installment_plan_id)).data;await call(w,'put','/payments/'+payments[0].id,{status:'Done',mode:'Cash',payment_date:payments[0].payment_date});
 await pdf('payments',payments[0].id,'EMI receipt');await pdf('estimates',quote.id,quote.number);
 const shares=await db.collection('_document_shares').get();assert.equal(shares.size,3);for(const share of shares.docs){const chunks=await share.ref.collection('chunks').get();const encoded=chunks.docs.sort((a,b)=>a.data().index-b.data().index).map(d=>d.data().data).join('');assert.equal(Buffer.from(encoded,'base64').subarray(0,5).toString(),'%PDF-');}
 const oldCount=await count();await db.doc('_sms_gateway/config').update({enabled:false});await open(w,invoice.number);await item(w,'Send SMS');await wait(w,"document.querySelector('.sms-toast-error')?.textContent.includes('gateway')");assert.equal(await count(),oldCount);assert.equal(await js(w,"Boolean(document.querySelector('.shop-modal'))"),false);
 console.log('PASS: immediate SMS with toast, saved defaults, duplicate prevention, invoice/EMI/quotation PDFs prepared and sent without dialogs, valid PDF bytes and gateway error toast. Emulator only; no real SMS sent.');
}
app.whenReady().then(run).catch(async e=>{console.error(e);for(const w of windows){console.log(await w.webContents.executeJavaScript('document.body.innerText'));}process.exitCode=1;}).finally(()=>{windows.forEach(w=>w.destroy());app.exit(process.exitCode||0);});
