const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8089';process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9098';
const project='your-firebase-project',owner=require('../frontend/src/firebase/owner.json');
const {initializeApp}=require('firebase-admin/app'),{getAuth}=require('firebase-admin/auth'),{getFirestore}=require('firebase-admin/firestore');initializeApp({projectId:project});
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-template-editor-')));app.disableHardwareAcceleration();let windows=[];
async function run(){
 assert.ok((await fetch(`http://127.0.0.1:8089/emulator/v1/projects/${project}/databases/(default)/documents`,{method:'DELETE'})).ok);
 const auth=getAuth(),db=getFirestore();for(const user of (await auth.listUsers()).users)await auth.deleteUser(user.uid);
 for(const [id,email,role,name] of [[owner.uid,'templates-owner@test.example','owner','Owner'],['template-cashier','templates-cashier@test.example','cashier','Cashier']]){await auth.createUser({uid:id,email,password:'Templates-Test-12345'});await db.doc('_spark_staff/'+id).set({id,email,role,name,active:true,version:1});}
 await db.doc('_spark_shop/main').set({revision:0,updated_at:new Date().toISOString(),sequences:{}});
 await db.doc('_sms_messages/already-queued').set({id:'already-queued',text:'Original queued wording',status:'queued',created_at:new Date(),updated_at:new Date()});
 const js=(win,code)=>win.webContents.executeJavaScript(code,true);
 async function create(partition,email){const win=new BrowserWindow({show:false,width:1250,height:1050,webPreferences:{partition}});windows.push(win);await win.loadURL('http://localhost:3000');await js(win,`import('/src/services/api.ts').then(m=>{window.testAPI=m.default})`);assert.equal((await call(win,'post','/access/login',{email,password:'Templates-Test-12345'})).status,200);await win.reload();await js(win,`import('/src/services/api.ts').then(m=>{window.testAPI=m.default})`);await wait(win,`[...document.querySelectorAll('button')].some(b=>b.textContent==='SMS messages')`);return win;}
 const call=(win,method,url,body={})=>js(win,`window.testAPI.request({method:${JSON.stringify(method)},url:${JSON.stringify(url)},data:${JSON.stringify(body)}}).then(r=>({status:r.status,data:r.data})).catch(e=>({status:e.response?.status,error:e.response?.data?.error}))`);
 const wait=(win,condition)=>js(win,`new Promise((resolve,reject)=>{const end=Date.now()+15000;const tick=()=>{if(${condition})return resolve();if(Date.now()>end)return reject(Error('Timeout: '+${JSON.stringify(condition)}));setTimeout(tick,50)};tick()})`);
 const click=(win,label)=>js(win,`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)}).click()`);
 const first=await create('owner','templates-owner@test.example');await wait(first,`[...document.querySelectorAll('button')].some(b=>b.textContent==='SMS messages')`);await click(first,'SMS messages');await wait(first,`[...document.querySelectorAll('button')].some(b=>b.textContent==='Edit default templates')`);await click(first,'Edit default templates');await wait(first,`document.querySelector('[aria-label="Default wording"]')?.value.includes('{{balance}}')`);
 const original=await js(first,`document.querySelector('[aria-label="Default wording"]').value`),custom=original.replace('YOUR INVOICE','THANK YOU FOR YOUR PURCHASE');
 await js(first,`(()=>{const field=document.querySelector('[aria-label="Default wording"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(custom)});field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await wait(first,`document.querySelector('.sms-message-bubble').textContent.includes('THANK YOU FOR YOUR PURCHASE')`);await click(first,'Save default template');await wait(first,`document.body.innerText.includes('Default template saved')`);
 const saved=(await db.doc('_sms_templates/invoice').get()).data();assert.equal(saved.body,custom);assert.equal(saved.version,1);
 const out=path.join(__dirname,'../.test-data/template-editor');fs.mkdirSync(out,{recursive:true});await js(first,'new Promise(resolve=>setTimeout(resolve,650))');await first.webContents.capturePage();fs.writeFileSync(path.join(out,'desktop.png'),(await first.webContents.capturePage()).toPNG());
 first.setSize(390,844);await js(first,`document.querySelector('.sms-preview-panel').scrollIntoView({block:'start'})`);await js(first,'new Promise(resolve=>setTimeout(resolve,650))');await first.webContents.capturePage();assert.ok(await js(first,'document.documentElement.scrollWidth<=innerWidth+1'));fs.writeFileSync(path.join(out,'mobile.png'),(await first.webContents.capturePage()).toPNG());
 await click(first,'Close');
 async function compose(win){await js(win,`window.dispatchEvent(new CustomEvent('shopsuite-compose-sms',{detail:{template:'invoice',customer_name:'Priya',phone:'9876543210',fields:{invoice:'INV-42',total:'1000',paid:'200',balance:'800'}}}))`);await wait(win,`document.querySelector('[role=dialog] textarea')?.value.includes('Priya')`);return js(win,`document.querySelector('[role=dialog] textarea').value`);}
 const second=await create('second-owner','templates-owner@test.example');let message=await compose(second);assert.ok(message.includes('THANK YOU FOR YOUR PURCHASE'));assert.ok(message.includes('Balance: Rs. 800.00'));assert.ok(!message.includes('Due date:'));
 assert.equal((await call(first,'put','/sms/templates/invoice',{body:custom,expected_version:0})).status,409);
 assert.equal((await call(first,'put','/sms/templates/invoice',{body:custom.replace('{{balance}}',''),expected_version:1})).status,400);
 const cashier=await create('cashier','templates-cashier@test.example');assert.equal((await call(cashier,'get','/sms/templates')).data[0].body,custom);message=await compose(cashier);assert.ok(message.includes('THANK YOU FOR YOUR PURCHASE'));
 assert.equal((await call(cashier,'put','/sms/templates/invoice',{body:custom,expected_version:1})).status,403);
 const login=await (await fetch('http://127.0.0.1:9098/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=test',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'templates-cashier@test.example',password:'Templates-Test-12345',returnSecureToken:true})})).json();
 const rest=`http://127.0.0.1:8089/v1/projects/${project}/databases/(default)/documents/_sms_templates/invoice`;
 assert.equal((await fetch(rest)).status,403);
 assert.equal((await fetch(rest,{method:'PATCH',headers:{'Content-Type':'application/json',Authorization:'Bearer '+login.idToken},body:JSON.stringify({fields:{id:{stringValue:'invoice'},body:{stringValue:custom},version:{integerValue:'2'},updated_by:{stringValue:'template-cashier'},updated_at:{timestampValue:new Date().toISOString()}}})})).status,403);
 assert.equal((await call(first,'delete','/sms/templates/invoice',{expected_version:1})).status,200);assert.equal((await db.doc('_sms_templates/invoice').get()).data().version,2);
 await js(second,`document.querySelector('[aria-label="Close dialog"]').click()`);message=await compose(second);assert.ok(message.includes('YOUR INVOICE'));assert.ok(!message.includes('THANK YOU FOR YOUR PURCHASE'));
 assert.equal((await db.doc('_sms_messages/already-queued').get()).data().text,'Original queued wording');
 console.log('PASS: owner editor save/preview, cross-session and cashier use, required placeholders, optimistic conflicts, direct-rule authorization, original reset, fresh defaults on next compose and immutable queued wording. No SMS sent.');
}
app.whenReady().then(run).catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{windows.forEach(win=>win.destroy());app.exit(process.exitCode||0);});
