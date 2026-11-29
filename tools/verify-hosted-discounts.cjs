const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const {initializeApp,cert}=require('firebase-admin/app'),{getAuth}=require('firebase-admin/auth');
const root=path.resolve(__dirname,'..'),config=require('../frontend/src/firebase/config.json'),owner=require('../frontend/src/firebase/owner.json');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-estimates-readonly-')));app.disableHardwareAcceleration();
let win,server;
app.whenReady().then(async()=>{try{
 let base=`https://${config.projectId}.web.app`;
 if(process.env.SHOPSUITE_VERIFY_LOCAL==='1'){
  const express=require('express'),api=express();api.use(express.static(path.join(root,'frontend/dist-firebase')));api.get(/.*/,(_req,res)=>res.sendFile(path.join(root,'frontend/dist-firebase/index.html')));
  server=api.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));base='http://127.0.0.1:'+server.address().port;
 }
 const key=JSON.parse(fs.readFileSync(path.join(root,'backend/firebaseServiceAccountKey.json')));assert.equal(key.project_id,config.projectId);
 initializeApp({credential:cert(key)});const token=await getAuth().createCustomToken(owner.uid);
 const built=await require('esbuild').build({stdin:{contents:`import {initializeApp} from 'firebase/app';import {getAuth,setPersistence,browserLocalPersistence,signInWithCustomToken} from 'firebase/auth';window.testSignIn=async token=>{const auth=getAuth(initializeApp(${JSON.stringify(config)},'shopsuite-free'));await setPersistence(auth,browserLocalPersistence);await signInWithCustomToken(auth,token);};`,resolveDir:root},bundle:true,write:false,format:'iife',platform:'browser'});
 win=new BrowserWindow({show:false,width:1360,height:1000,webPreferences:{offscreen:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const wait=async code=>{const end=Date.now()+30000;while(Date.now()<end){if(await js(`Boolean(${code})`))return;await new Promise(r=>setTimeout(r,100));}throw Error('Timeout: '+code);};
 const click=text=>js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing button');b.click();})()`);
 const input=(label,value)=>js(`(()=>{const e=document.querySelector('input[aria-label="${label}"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(String(value))});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await win.loadURL(base);await js(built.outputFiles[0].text+';void 0;');await js(`testSignIn(${JSON.stringify(token)})`);await win.loadURL(base);

 await wait("document.querySelector('.shop-sidebar')");
 await click('Sales & invoices');
 await wait("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='New invoice')");
 await click('New invoice');await wait("document.querySelector('.shop-editor-page')");
 await click('+ Add customer');await wait("document.querySelector('[role=dialog]')");
 assert.ok(await js("document.querySelector('[role=dialog]').textContent.includes('Mobile number (optional)')"));
 assert.ok(await js("!document.querySelector('[role=dialog] input[aria-label=\"Mobile number (optional)\"]')?.required"));
 await js("document.querySelector('[aria-label=\"Close dialog\"]').click()");await click('Cancel');
 console.log('PASS: live Add customer form labels mobile as optional.');
 const chunk=fs.readdirSync(path.join(root,'frontend/dist-firebase/assets')).find(n=>n.startsWith('client-'));
 await js("import('/assets/"+chunk+"').then(m=>{window.discountAPI=m.firebaseAdapter;})");
 const call=url=>js('window.discountAPI({method:"get",url:'+JSON.stringify(url)+',headers:{}}).then(r=>r.data)');
 const invoices=await call('/invoices');
 const sample=invoices.find(d=>d.number==='INV-260005')||invoices.find(d=>(d.original_lines||d.lines||[]).some(l=>Number(l.discount)>0));
 assert.ok(sample,'No discounted invoice available');
 const plain=invoices.find(d=>!(d.original_lines||d.lines||[]).some(l=>Number(l.discount)>0)&&!Number(d.discount));
 for(const doc of [sample,plain].filter(Boolean)){
 const html=await call('/invoices/'+doc.id+'/print?paper=A5&language=gu');
 assert.equal(typeof html,'string');
 const discount=(doc.original_lines||doc.lines||[]).some(l=>Number(l.discount)>0);
 const result=await js('(()=>{const d=new DOMParser().parseFromString('+JSON.stringify(html)+',"text/html");return {headers:d.querySelectorAll("th").length,rows:[...d.querySelectorAll("tbody tr")].map(r=>[...r.cells].map(c=>c.textContent)),summary:d.querySelector(".totals").textContent};})()');
 assert.equal(result.headers,discount?6:5);
 assert.ok(result.rows.every(r=>r.length===result.headers&&!r[1].includes('Discount:')));
 if(discount)assert.ok(result.rows.some(r=>Number(r[4])>0));
 else assert.ok(!result.summary.includes('Bill discount:'));
 console.log('PASS: live '+doc.number+' has '+result.headers+' columns and no discount text under description');
 if(discount){const preview=new BrowserWindow({show:false,width:1000,height:900,webPreferences:{offscreen:true}});await preview.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));await new Promise(r=>setTimeout(r,600));fs.writeFileSync(path.join(root,'.test-data/live-discount.png'),(await preview.webContents.capturePage()).toPNG());preview.destroy();}
 }
 const expected=JSON.parse(fs.readFileSync(path.join(root,'frontend/dist-firebase/shopsuite-app.json'))),release=await (await fetch(base+'/shopsuite-app.json')).json();assert.equal(release.buildId,expected.buildId);
 console.log('PASS: latest hosted release verified. No business records changed.');
 win.destroy();server?.close();app.exit(0);
}catch(error){console.error(error.message);win?.destroy();server?.close();app.exit(1);}});
