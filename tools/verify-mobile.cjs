const {app,BrowserWindow}=require('electron');
const {mkdtempSync,copyFileSync,mkdirSync,writeFileSync}=require('fs');
const os=require('os'),path=require('path'),assert=require('assert/strict');
process.env.EMI_DATA_DIR=mkdtempSync(path.join(os.tmpdir(),'shopsuite-mobile-'));
process.env.AUTH_REQUIRED='1';process.env.HUB_MODE='1';
copyFileSync(path.join(process.env.APPDATA,'EMI Manager','emi-data.json'),path.join(process.env.EMI_DATA_DIR,'emi-data.json'));
app.setPath('userData',path.join(process.env.EMI_DATA_DIR,'profile'));app.commandLine.appendSwitch('force-device-scale-factor','1');
app.whenReady().then(async()=>{let server;try{
 const {provisionOwner,addStaff}=await import('../backend/dist/security/access.js');await provisionOwner('owner@example.com','Mobile-Test-12345');await addStaff({name:'Mobile Cashier',email:'cashier@test.example',password:'Cashier-Test-12345',role:'cashier'});await addStaff({name:'Mobile Technician',email:'technician@test.example',password:'Technician-Test-12345',role:'technician'});
 const {default:api}=await import('../backend/dist/app.js');const {startHub}=await import('../backend/dist/security/hub.js');const hub=await startHub(api,0);server=hub.server;
 const win=new BrowserWindow({show:false,width:390,height:844,webPreferences:{offscreen:true,contextIsolation:true,nodeIntegration:false}});win.setContentSize(390,844);
 win.webContents.session.setCertificateVerifyProc((request,callback)=>{const fingerprint=new (require('crypto').X509Certificate)(request.certificate.data).fingerprint256.replace(/:/g,'').toLowerCase();callback(fingerprint===hub.fingerprint?0:-3);});
 const js=code=>win.webContents.executeJavaScript(code);const wait=async code=>{const deadline=Date.now()+15000;while(Date.now()<deadline){if(await js(code))return;await new Promise(r=>setTimeout(r,50));}throw Error('Timed out: '+code);};
 const click=label=>js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!b)throw Error('Missing button');b.click()})()`);
 const out=path.join(__dirname,'../.test-data/mobile-review');mkdirSync(out,{recursive:true});const screenshot=async name=>writeFileSync(path.join(out,name+'.png'),(await win.webContents.capturePage()).toPNG());
 await win.loadURL(hub.url);await wait("document.body.innerText.includes('Welcome to your shop')");await screenshot('login');
 await js(`fetch('/api/access/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'owner@example.com',password:'Mobile-Test-12345'})}).then(r=>r.json())`);await win.reload();await wait("document.body.innerText.includes('Your shop at a glance')");await screenshot('overview');
 assert.ok(await js("document.querySelector('.shop-sidebar').getBoundingClientRect().right<=1"));
 await js("document.querySelector('[aria-label=\"Open navigation\"]').click()");await click('Shop & bill settings');await wait("document.body.innerText.includes('Connect Android phones')");await screenshot('staff-pairing');
 const device=await js("fetch('/api/devices').then(r=>r.json())");assert.ok(device.fingerprint===hub.fingerprint);assert.ok(device.addresses.length>0);assert.ok(device.addresses[0].qr.startsWith('data:image/png'));
 await js("document.querySelector('[aria-label=\"Open navigation\"]').click()");await click('Estimates & quotations');await wait("document.body.innerText.includes('EST-0001')");await js("[...document.querySelectorAll('.shop-table button')].find(b=>b.textContent.trim()==='Open').click()");await wait("document.querySelector('iframe')?.contentWindow?.printReady===true");
 const distribution=await js("Array.from(document.querySelector('iframe').contentDocument.querySelectorAll('.page')).map(p=>p.querySelectorAll('tbody tr').length)");assert.deepEqual(distribution,[13]);
 // The phone bridge receives the already paginated, script-free document.
 await js("window.__nativePrint=null;window.ShopSuiteAndroid={printDocument:(html,title,paper)=>window.__nativePrint={html,title,paper}};void 0;");await click('Print / save PDF');
 const print=await js('window.__nativePrint');assert.equal(print.paper,'A5');assert.ok(!print.html.includes('<script'));assert.equal((print.html.match(/<tr>/g)||[]).length,14);await screenshot('print-preview');
 await js("document.querySelector('[aria-label=\"Close dialog\"]').click()");
 await js("document.querySelector('[aria-label=\"Open navigation\"]').click()");await click('Sales reports');await wait("document.body.innerText.includes('Export CSV')");await js("window.__export=null;window.ShopSuiteAndroid={saveFile:(data,name,mime)=>window.__export={data,name,mime}};void 0;");await click('Export CSV');await wait('!!window.__export');const exported=await js('window.__export');assert.equal(exported.name,'shopsuite-sales.csv');assert.equal(exported.mime,'text/csv');
 await win.loadURL(hub.url);await wait("document.body.innerText.includes('Your shop at a glance')"); // Saved sign-in, no prompt.
 await js("fetch('/api/access/logout',{method:'POST'}).then(r=>r.json())");await js("fetch('/api/access/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'cashier@test.example',password:'Cashier-Test-12345'})}).then(r=>r.json())");await win.loadURL(hub.url);await wait("document.body.innerText.includes('Mobile Cashier')");assert.ok(!(await js('document.body.innerText')).includes('Shop & bill settings'));
 await js("fetch('/api/access/logout',{method:'POST'}).then(r=>r.json())");await js("fetch('/api/access/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'technician@test.example',password:'Technician-Test-12345'})}).then(r=>r.json())");await win.loadURL(hub.url);await wait("document.body.innerText.includes('Mobile Technician')");assert.ok((await js('document.body.innerText')).includes('Repairs & service jobs'));await js("document.querySelector('[aria-label=\"Open navigation\"]').click()");await click('Products & stock');await wait("document.querySelectorAll('.shop-table tbody tr').length>0");assert.ok(await js("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Add product').disabled"));
 console.log('PASS: encrypted hub, 390px login/navigation, owner staff/pairing screens, saved session, cashier navigation, and Android A5 print bridge with all 13 items.');
 win.destroy();server.close();app.exit(0);
 }catch(error){console.error(error);server?.close();app.exit(1);}});
