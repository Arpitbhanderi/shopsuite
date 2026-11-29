// Isolated Firebase emulators only. This verifier never contacts a SIM or sends SMS.
const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8089';process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9098';
const project='your-firebase-project',owner=require('../frontend/src/firebase/owner.json');
const {initializeApp}=require('firebase-admin/app'),{getAuth}=require('firebase-admin/auth'),{getFirestore}=require('firebase-admin/firestore');
initializeApp({projectId:project});
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-sms-test-')));app.disableHardwareAcceleration();
let win,cashierWindow;
async function run(){
 const cleared=await fetch(`http://127.0.0.1:8089/emulator/v1/projects/${project}/databases/(default)/documents`,{method:'DELETE'});assert.ok(cleared.ok);
 const auth=getAuth(),db=getFirestore();for(const user of (await auth.listUsers()).users)await auth.deleteUser(user.uid);
 await auth.createUser({uid:owner.uid,email:'sms-owner@test.example',password:'Sms-Test-12345'});
 await auth.createUser({uid:'sms-cashier',email:'sms-cashier@test.example',password:'Sms-Test-12345'});
 await db.doc('_spark_staff/'+owner.uid).set({id:owner.uid,email:'sms-owner@test.example',name:'Owner',role:'owner',active:true,version:1});
 await db.doc('_spark_staff/sms-cashier').set({id:'sms-cashier',email:'sms-cashier@test.example',name:'Cashier',role:'cashier',active:true,version:1});
 await db.doc('_spark_shop/main').set({revision:0,updated_at:new Date().toISOString(),sequences:{}});
 await db.doc('_spark_shop/main/customers/customer-1').set({id:'customer-1',name:'SMS Customer',mobile:'9876543210'});
 async function windowFor(partition){const w=new BrowserWindow({show:false,width:1250,height:1000,webPreferences:{partition,contextIsolation:true}});await w.loadURL('http://localhost:3000');await w.webContents.executeJavaScript(`import('/src/services/api.ts').then(m=>{window.testAPI=m.default})`);return w;}
 win=await windowFor('owner');
 const js=async(code,w=win)=>{try{return await w.webContents.executeJavaScript(code,true)}catch(e){throw Error(code.slice(0,300)+' :: '+e.message)}};
 const call=(method,url,data={},id,w=win)=>js(`window.testAPI.request({method:${JSON.stringify(method)},url:${JSON.stringify(url)},data:${JSON.stringify(data)},headers:${JSON.stringify(id?{'X-Request-ID':id}:{})}}).then(r=>({status:r.status,data:r.data})).catch(e=>({status:e.response?.status,error:e.response?.data?.error||e.message}))`,w);
 const waitFor=expression=>js(`new Promise((resolve,reject)=>{const end=Date.now()+12000;const tick=()=>{if(${expression})return resolve(true);if(Date.now()>end)return reject(Error('UI timeout'));setTimeout(tick,50)};tick()})`);
 assert.equal((await call('post','/access/login',{email:'sms-owner@test.example',password:'Sms-Test-12345'})).status,200);
 await js(`window.ShopSuiteAndroid={smsGatewayState:()=>JSON.stringify({device_id:'test-phone',enabled:true,running:true,error:''}),enableSmsGateway:json=>{window.nativeSession=JSON.parse(json)},stopSmsGateway:()=>{window.nativeStopped=true}};void 0`);
 assert.equal((await call('put','/sms/gateway',{enabled:true})).status,200);
 const session=await js('window.nativeSession');assert.equal(session.uid,owner.uid);assert.ok(session.refresh_token);
 // Verify refresh endpoint shape used by the native REST client, without live credentials.
 const refreshed=await fetch('http://127.0.0.1:9098/securetoken.googleapis.com/v1/token?key=test-key',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:session.refresh_token})});assert.ok(refreshed.ok);const refreshedBody=await refreshed.json();assert.equal(JSON.parse(Buffer.from(refreshedBody.id_token.split('.')[1],'base64url')).aud,project);
 const id='11111111-1111-4111-8111-111111111111';
 let result=await call('post','/sms/messages',{phone:'98765 43210',text:'Payment received ₹1500. Thank you.',customer_id:'customer-1',customer_name:'SMS Customer',source:'EMI receipt'},id);
 assert.equal(result.status,200,JSON.stringify(result));
 assert.equal((await db.doc('_sms_messages/'+id).get()).data().phone,'+919876543210');
 await call('post','/sms/messages',{phone:'9876543210',text:'Payment received ₹1500. Thank you.'},id);assert.equal((await db.collection('_sms_messages').get()).size,1);
 // A desktop clock slightly ahead must not push expiry past the server's 24h ceiling.
 const skewedId='44444444-4444-4444-8444-444444444444';
 await js('window.realDateNow=Date.now;Date.now=()=>window.realDateNow()+30*60*1000;void 0');
 try {
  const skewed=await call('post','/sms/messages',{phone:'9876543210',text:'Clock skew regression'},skewedId);
  assert.equal(skewed.status,200,JSON.stringify(skewed));
 } finally { await js('Date.now=window.realDateNow;delete window.realDateNow;void 0'); }
 const skewed=(await db.doc('_sms_messages/'+skewedId).get()).data();
 assert.ok(skewed.expires_at.toMillis()-skewed.created_at.toMillis()<24*60*60*1000);
 assert.equal((await call('post',`/sms/messages/${skewedId}/cancel`)).status,200);
 assert.notEqual((await call('post','/sms/messages',{phone:'123',text:'Invalid'})).status,200);
 assert.notEqual((await call('post','/sms/messages',{phone:'9876543210',text:'x'.repeat(481)})).status,200);
 const root=`projects/${project}/databases/(default)/documents`,base='http://127.0.0.1:8089/v1/'+root;
 const headers={'Content-Type':'application/json',Authorization:'Bearer '+session.id_token};
 async function restDocument(id){const r=await fetch(base+'/_sms_messages/'+id,{headers});assert.ok(r.ok);return r.json();}
 async function commit(id,values,version){const fields=Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{stringValue:value}]));return fetch(base+':commit',{method:'POST',headers,body:JSON.stringify({writes:[{update:{name:root+'/_sms_messages/'+id,fields},updateMask:{fieldPaths:Object.keys(fields)},currentDocument:version?{updateTime:version}:{exists:true},updateTransforms:[{fieldPath:'updated_at',setToServerValue:'REQUEST_TIME'}]}]})});}
 const before=await restDocument(id);
 let r=await commit(id,{status:'sending',device_id:'wrong-phone',generation:session.generation,error:''},before.updateTime);assert.equal(r.status,403);
 r=await commit(id,{status:'sending',device_id:session.device_id,generation:session.generation,error:''},before.updateTime);assert.ok(r.ok,await r.text());
 r=await commit(id,{status:'sending',device_id:session.device_id,generation:session.generation,error:''},before.updateTime);assert.ok(!r.ok,'Concurrent claim must fail');
 assert.notEqual((await call('post',`/sms/messages/${id}/cancel`)).status,200);
 r=await commit(id,{text:'Tampered recipient message'},null);assert.equal(r.status,403);
 r=await commit(id,{status:'sent',error:''},null);assert.ok(r.ok,await r.text());
 r=await commit(id,{status:'delivered',error:''},null);assert.ok(r.ok,await r.text());
 cashierWindow=await windowFor('cashier');assert.equal((await call('post','/access/login',{email:'sms-cashier@test.example',password:'Sms-Test-12345'},undefined,cashierWindow)).status,200);
 assert.equal((await call('put','/sms/gateway',{enabled:false},undefined,cashierWindow)).status,403);
 const cancelledId='22222222-2222-4222-8222-222222222222';assert.equal((await call('post','/sms/messages',{phone:'+919876543210',text:'Reminder'},cancelledId,cashierWindow)).status,200);
 assert.equal((await call('post',`/sms/messages/${cancelledId}/cancel`,{},undefined,cashierWindow)).status,200);
 // Queued messages cannot be marked sent without an exclusive claim.
 const queuedId='33333333-3333-4333-8333-333333333333';await call('post','/sms/messages',{phone:'9876543210',text:'Queued'},queuedId);
 r=await commit(queuedId,{status:'sent',error:''},null);assert.equal(r.status,403);
 const expired=(await db.doc('_sms_messages/'+queuedId).get()).data();await db.doc('_sms_messages/'+queuedId).update({expires_at:new Date(Date.now()-1000)});
 r=await commit(queuedId,{status:'sending',device_id:session.device_id,generation:session.generation,error:''},null);assert.equal(r.status,403);
 r=await commit(queuedId,{status:'failed',device_id:session.device_id,generation:session.generation,error:'Message expired before sending'},null);assert.ok(r.ok,await r.text());
 await waitFor(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='SMS messages')`);await js(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='SMS messages').click()`);
 await waitFor(`document.body.innerText.includes('Payment received ₹1500. Thank you.')&&document.body.innerText.includes('delivered')`);
 await js(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='New SMS').click()`);await waitFor(`document.querySelector('[role=dialog] input[type=tel]')`);
 const input=(selector,value)=>js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 await input('input[type=tel]','9876543210');await input('textarea','A test composed in the shop tool');
 const out=path.join(__dirname,'../.test-data/sms-gateway');fs.mkdirSync(out,{recursive:true});
 const paint=()=>js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');await paint();fs.writeFileSync(path.join(out,'composer.png'),(await win.webContents.capturePage()).toPNG());
 await js(`[...document.querySelectorAll('button')].find(b=>b.textContent==='Send SMS').click()`);await waitFor(`document.querySelector('.sms-toast')?.textContent==='SMS queued for sending.'`);
await waitFor(`!document.querySelector('[role=dialog]')&&document.body.innerText.includes('A test composed in the shop tool')`);await paint();fs.writeFileSync(path.join(out,'history.png'),(await win.webContents.capturePage()).toPNG());
 assert.equal((await call('put','/sms/gateway',{enabled:false})).status,200);assert.equal(await js('window.nativeStopped'),true);
 assert.notEqual((await call('post','/sms/messages',{phone:'9876543210',text:'Disabled'})).status,200);
 await db.doc('_spark_staff/sms-cashier').update({active:false});await new Promise(r=>setTimeout(r,250));assert.equal((await call('get','/sms/messages',{},undefined,cashierWindow)).status,401);
 console.log('PASS: emulator rules, owner pairing, native token refresh/REST shape, normalized recipient, duplicate request, text limits, exclusive claim, cancellation race, immutable content, result transitions, expiry, cashier boundaries, revoked access, live history and UI composer. No real SMS was sent.');
}
app.whenReady().then(run).catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{win?.destroy();cashierWindow?.destroy();app.exit(process.exitCode||0);});
