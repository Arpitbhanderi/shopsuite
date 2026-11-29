const {spawn}=require('child_process');
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-exe-'));
const data=path.join(process.env.APPDATA,'EMI Manager','emi-data.json');
fs.copyFileSync(data,path.join(tmp,'emi-data.json'));
const crypto=require('crypto');const salt=crypto.randomBytes(24).toString('hex');const ownerId=crypto.createHash('sha256').update('owner@test.example').digest('hex');
fs.writeFileSync(path.join(tmp,'access.json'),JSON.stringify({staff:{[ownerId]:{id:ownerId,email:'owner@test.example',name:'Test Owner',role:'owner',active:true,version:1,password_hash:salt+':'+crypto.scryptSync('Packaged-Test-12345',salt,64).toString('hex')}},sessions:{}}));
const env={...process.env,EMI_DATA_DIR:tmp,HUB_PORT:'0',FIREBASE_CONFIG_PATH:path.join(tmp,'no-cloud-key.json')};
delete env.ELECTRON_RUN_AS_NODE;
const exe=path.resolve(process.argv[2]||'release/win-unpacked/ShopSuite.exe');
const child=spawn(exe,[`--user-data-dir=${path.join(tmp,'profile')}`,'--remote-debugging-port=19387'],{env,windowsHide:true,stdio:'ignore'});
let socket;
async function run(){
 let target;
 const deadline=Date.now()+60000;
 while(Date.now()<deadline){
  try{target=(await (await fetch('http://127.0.0.1:19387/json')).json()).find(t=>t.type==='page'&&t.url.startsWith('https://localhost:'));if(target)break;}catch{}
  await new Promise(r=>setTimeout(r,300));
 }
 assert.ok(target,'Packaged app did not open its local frontend');
 const base=new URL(target.url).origin;
 const request=(route,body)=>new Promise((resolve,reject)=>{const https=require('https');const req=https.request(base+route,{ca:fs.readFileSync(path.join(tmp,'network','server-cert.pem')),checkServerIdentity:()=>undefined,method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{}},res=>{let text='';res.on('data',part=>text+=part);res.on('end',()=>resolve({status:res.statusCode,text,cookie:res.headers['set-cookie']?.[0]?.split(';')[0]}));});req.on('error',reject);if(body)req.write(JSON.stringify(body));req.end();});
 assert.equal(JSON.parse((await request('/api/health')).text).status,'ok');
 socket=new WebSocket(target.webSocketDebuggerUrl);
 await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j;});
 let id=0;const pending=new Map();socket.onmessage=e=>{const m=JSON.parse(e.data);if(pending.has(m.id)){pending.get(m.id)(m.result);pending.delete(m.id);}};
 const command=(method,params={})=>new Promise((r,j)=>{const key=++id;const timer=setTimeout(()=>{pending.delete(key);j(new Error('Debugger command timed out: '+method));},15000);pending.set(key,result=>{clearTimeout(timer);r(result);});socket.send(JSON.stringify({id:key,method,params}));});
 for(let attempt=0;attempt<60;attempt++){const page=await command('Runtime.evaluate',{expression:"document.readyState==='complete'&&document.body.innerText.includes('Welcome to your shop')",returnByValue:true});if(page?.result?.value)break;await new Promise(r=>setTimeout(r,100));}
 const login=await request('/api/access/login',{email:'owner@test.example',password:'Packaged-Test-12345'});assert.equal(login.status,200);
 await command('Network.setCookie',{name:'zv_session',value:login.cookie.split('=')[1],url:base,secure:true,httpOnly:true,sameSite:'Strict'});
 await command('Page.reload');
 await new Promise(r=>setTimeout(r,300));
 let text='';
 for(let attempt=0;attempt<40;attempt++){
  await command('Runtime.evaluate',{expression:`(()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Shop overview');button?.click();})()`});
  const result=await command('Runtime.evaluate',{expression:'document.body.innerText',returnByValue:true});text=result?.result?.value||'';
  if(text.includes('Your shop at a glance'))break;await new Promise(r=>setTimeout(r,250));
 }
 assert.ok(text.includes('Your shop at a glance'),'Packaged dashboard failed to render: '+text.slice(0,1800));
 const bridge=await command('Runtime.evaluate',{expression:"typeof window.ShopSuiteDesktop?.printDocument",returnByValue:true});assert.equal(bridge.result.value,'function','Windows print bridge is missing');
 const invalidPrint=await command('Runtime.evaluate',{expression:"window.ShopSuiteDesktop.printDocument({paper:'Letter',html:'<html><head></head><body></body></html>',pages:1}).then(()=> 'unexpected print').catch(e=>e.message)",awaitPromise:true,returnByValue:true});assert.ok(invalidPrint.result.value.includes('Select A4 or A5'),'Windows print bridge failed: '+invalidPrint.result.value);
 // Reach the native document loader without opening a printer/save dialog.
 // A mismatched page count must fail only after the HTML has loaded correctly.
 for(const action of ['printDocument','saveDocumentPDF']){
  const loaded=await command('Runtime.evaluate',{expression:`window.ShopSuiteDesktop.${action}({paper:'A5',pages:2,html:'<!doctype html><html><head><meta charset="utf-8"></head><body><!--'+'ગ'.repeat(300000)+'--><div class="page">INV-260706 ઝણકાર વિઝન</div></body></html>'}).then(()=> 'unexpected output').catch(e=>e.message)`,awaitPromise:true,returnByValue:true});
  assert.ok(loaded.result.value.includes('Print layout changed'),'Packaged document loading failed: '+loaded.result.value.slice(0,200));
 }

 // Exercise supplier opening debt and remote payments against the isolated copy.
 const supplierChecks=await command('Runtime.evaluate',{expression:`(async()=>{
  const request=async(url,body)=>{const r=await fetch('/api'+url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const data=await r.json();if(!r.ok)throw Error(JSON.stringify(data));return data;};
  const name='Packaged supplier '+Date.now(),date='2026-10-22';
  await request('/suppliers/profile',{name});
  await request('/suppliers/opening-balance',{supplier:name,amount:5000,date});
  let s=(await request('/suppliers')).find(s=>s.name===name);
  await request('/business/supplier-payments',{supplier:name,purchase_id:s.purchases[0].id,amount:1000,mode:'UPI',date});
  s=(await request('/suppliers')).find(s=>s.name===name);
  return {balance:s.balance,visits:s.visits.length,payments:s.payments.length};
 })()`,awaitPromise:true,returnByValue:true});
 assert.deepEqual(supplierChecks.result?.value,{balance:4000,visits:0,payments:1},'Packaged supplier changes missing: '+JSON.stringify(supplierChecks));
 await command('Runtime.evaluate',{expression:`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Suppliers & visits').click()`});
 for(let attempt=0;attempt<40;attempt++){const page=await command('Runtime.evaluate',{expression:"document.body.innerText.includes('+ Record payment') && document.body.innerText.includes('Packaged supplier')",returnByValue:true});if(page?.result?.value)break;await new Promise(r=>setTimeout(r,100));}
 const supplierUI=await command('Runtime.evaluate',{expression:"document.body.innerText.includes('+ Record payment') && document.body.innerText.includes('Packaged supplier')",returnByValue:true});
 assert.equal(supplierUI.result.value,true,'Packaged supplier UI missing');
 const estimate=Object.values(JSON.parse(fs.readFileSync(data,'utf8')).estimates).find(e=>e.number==='EST-0001');
 assert.ok(estimate);
 const printResult=await command('Runtime.evaluate',{expression:`fetch('/api/estimates/${estimate.id}/print?paper=A5&language=gu').then(r=>r.text())`,awaitPromise:true,returnByValue:true});
 const print=printResult.result.value;
 assert.ok(print.includes('async function paginate()'));
 assert.ok(print.includes('page.compact'));
 console.log('PASS: packaged EXE launches, dashboard renders, API works, supplier balances/payments, latest print template and Windows print bridge are included. Data and Firebase isolated.');
 socket.send(JSON.stringify({id:++id,method:'Browser.close'}));
 await new Promise(r=>setTimeout(r,300));
}
run().then(()=>{socket?.close();}).catch(e=>{console.error(e);socket?.close();child.kill();process.exitCode=1;});
