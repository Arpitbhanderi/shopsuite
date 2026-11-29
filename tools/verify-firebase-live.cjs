const {app,BrowserWindow}=require('electron');
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict');
const {initializeApp,cert}=require('firebase-admin/app');const {getAuth}=require('firebase-admin/auth');
const root=path.resolve(__dirname,'..');const config=require('../frontend/src/firebase/config.json');const owner=require('../frontend/src/firebase/owner.json');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-live-'));app.setPath('userData',temp);
let win,localServer;
let baseURL=`https://${config.projectId}.web.app`;
async function verifyWindowsPrint(html,paper,expectedPages,name){
 const printing=require('../electron/print-document.cjs');
 const options=printing.printOptions(paper);assert.equal(options.pageSize,paper);assert.equal(options.scaleFactor,100);assert.equal(options.pagesPerSheet,1);assert.equal(options.margins.top,23);
 const output=await printing.prepareDocument({html,title:'Print verification',paper,pages:expectedPages});
 try{
  const margin=options.margins.top/96;
  const pdf=await output.webContents.printToPDF({pageSize:paper,preferCSSPageSize:false,printBackground:true,margins:{top:margin,bottom:margin,left:margin,right:margin}});
  assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,expectedPages,'Windows print page count differs from preview: '+name);
  fs.writeFileSync(path.join(root,'.test-data','windows-'+name+'.pdf'),pdf);
 }finally{output.destroy();}
}
async function run(){
 if(process.env.SHOPSUITE_VERIFY_LOCAL==='1'){
  const express=require('express');const server=express();server.use(express.static(path.join(root,'frontend/dist-firebase')));server.get(/.*/,(_req,res)=>res.sendFile(path.join(root,'frontend/dist-firebase/index.html')));
  localServer=await new Promise(resolve=>{const listener=server.listen(0,'127.0.0.1',()=>resolve(listener));});baseURL='http://127.0.0.1:'+localServer.address().port;
 }
 assert.ok(!process.env.FIRESTORE_EMULATOR_HOST&&!process.env.FIREBASE_AUTH_EMULATOR_HOST);
 assert.throws(()=>require('../electron/print-document.cjs').printOptions('Letter'));
 const key=JSON.parse(fs.readFileSync(path.join(root,'backend/firebaseServiceAccountKey.json')));assert.equal(key.project_id,config.projectId);
 initializeApp({credential:cert(key)});const token=await getAuth().createCustomToken(owner.uid);
 const built=await require('esbuild').build({stdin:{contents:`import {initializeApp} from 'firebase/app';import {getAuth,setPersistence,browserLocalPersistence,signInWithCustomToken} from 'firebase/auth';window.liveSignIn=async function(token){const auth=getAuth(initializeApp(${JSON.stringify(config)},'shopsuite-free'));await setPersistence(auth,browserLocalPersistence);await signInWithCustomToken(auth,token);};`,resolveDir:root},bundle:true,write:false,format:'iife',platform:'browser'});
 win=new BrowserWindow({show:false,width:390,height:844,webPreferences:{nodeIntegration:false,contextIsolation:true}});
 await win.loadURL(baseURL);await win.webContents.executeJavaScript(built.outputFiles[0].text+';void 0;');await win.webContents.executeJavaScript(`liveSignIn(${JSON.stringify(token)})`);await win.reload();
 const chunk=fs.readdirSync(path.join(root,'frontend/dist-firebase/assets')).find(n=>n.startsWith('client-'));
 await win.webContents.executeJavaScript(`import('/assets/${chunk}').then(m=>{window.liveAPI=m.firebaseAdapter;})`);
 const call=async(url)=>{try{return await win.webContents.executeJavaScript(`window.liveAPI({method:'get',url:${JSON.stringify(url)},headers:{}}).then(r=>({status:r.status,data:r.data})).catch(e=>{throw new Error(e.response?.data?.error||e.message)})`);}catch(e){throw new Error(url+': '+e.message);}};
 assert.equal((await call('/access/me')).data.email,owner.email);
 const js=code=>win.webContents.executeJavaScript(code);
 async function waitFor(code){for(let i=0;i<150;i++){if(await js(code))return;await new Promise(r=>setTimeout(r,100));}throw Error('UI timed out: '+code);}
 const click=text=>js(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}).click()`);
 await waitFor("Boolean(document.querySelector('.shop-sidebar'))");
 if(process.env.SHOPSUITE_VERIFY_UPDATE_ONLY==='1'){
  const people=(await call('/customers')).data,plans=(await call('/emis')).data;
  let resolved=0;
  for(const plan of plans){const customer=people.find(c=>c.id===plan.customer_id);if(customer?.city||customer?.address){assert.ok(plan.city,'Existing plan location missing');resolved++;}}
  const example=people.find(c=>c.mobile);
  for(const [page,action] of [['Sales & invoices','New invoice'],['Estimates & quotations','New estimate']]){
   await click(page);await waitFor(`Boolean([...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(action)}))`);await click(action);await waitFor("Boolean(document.querySelector('.search-select input'))");
   assert.ok(await js("Boolean([...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Scan barcode with camera'))"));
   if(example){await js(`(()=>{const input=document.querySelector('.search-select input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(example.mobile)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await waitFor(`document.querySelectorAll('.search-select [role=option]').length<=${people.length+1}`);await new Promise(r=>setTimeout(r,250));assert.ok(await js(`Boolean([...document.querySelectorAll('.search-select [role=option]')].find(o=>o.textContent.includes(${JSON.stringify(example.name)})))`));assert.equal(await js("document.querySelector('.search-select input').value"),example.mobile);}
   const rate='[aria-label="Item 1 rate"]';await js(`(()=>{const input=document.querySelector(${JSON.stringify(rate)});input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await waitFor(`document.querySelector(${JSON.stringify(rate)}).value===''`);await js(`(()=>{const input=document.querySelector(${JSON.stringify(rate)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'007');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await waitFor(`document.querySelector(${JSON.stringify(rate)}).value==='7'`);
   await click('+ Add customer');await waitFor("Boolean(document.querySelector('[role=dialog]'))");for(const label of ['City / village','Pin code','Address'])assert.ok(await js(`document.querySelector('[role=dialog]').innerText.includes(${JSON.stringify(label)})`));await js("document.querySelector('[aria-label=\"Close dialog\"]').click()");
   if(page==='Sales & invoices'){
    await js("(()=>{const input=document.querySelector('[aria-label=\"Item 1 description\"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Sample invoice item');input.dispatchEvent(new Event('input',{bubbles:true}));})()");await waitFor("!document.querySelector('[aria-label=\"Sale type\"]').disabled");
    await js("(()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='installment'));s.value='installment';s.dispatchEvent(new Event('change',{bubbles:true}));})()");await waitFor("Boolean(document.querySelector('[role=dialog]'))");
    for(const label of ['File Charge','Down Payment','Financed Amount','EMI Day of Month','EMI End Date (auto)','Subscription ID','Plan ID'])assert.ok(await js(`document.querySelector('[role=dialog]').innerText.includes(${JSON.stringify(label)})`));
    const defaults=await js("Object.fromEntries([...document.querySelectorAll('[role=dialog] .shop-field')].filter(f=>f.querySelector('span')).map(f=>[f.querySelector('span').textContent,f.querySelector('input,select')?.value]))");assert.equal(defaults['Total EMIs *'],'8');assert.equal(defaults['EMI Day of Month (1-31)'],'4');assert.ok(!('Status' in defaults));
    const bounds=await js("(()=>{const r=document.querySelector('[role=dialog]').getBoundingClientRect();return {width:r.width,screen:innerWidth};})()");assert.ok(bounds.width<=bounds.screen);
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');await new Promise(resolve=>setTimeout(resolve,200));
    fs.writeFileSync(path.join(root,'.test-data','live-invoice-installment-popup.png'),(await win.webContents.capturePage()).toPNG());await js("document.querySelector('[aria-label=\"Close dialog\"]').click()");
   }
   await click('Cancel');
  }
  await click('Sales & invoices');await waitFor("Boolean([...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='New credit sale'))");await click('New credit sale');await waitFor("Boolean(document.querySelector('.shop-editor-page'))");assert.ok(await js("document.querySelector('.shop-document-header h1').textContent.includes('CDS-')"));await click('Cancel');
  const khataAccounts=(await call('/shop/credit-accounts')).data;await js("[...document.querySelectorAll('.shop-sidebar button')].find(b=>b.textContent.includes('Credit accounts')).click();void 0;");await waitFor("document.querySelector('[aria-label=\"Filter records\"]')?.value==='khata'");await waitFor(`document.querySelectorAll('.shop-table tbody tr').length===${khataAccounts.filter(a=>a.invoices.length>0).length}`);for(const value of ['khata','due','overdue','paid','none','all'])assert.ok(await js(`Boolean(document.querySelector('[aria-label="Filter records"] option[value=${JSON.stringify(value)}]'))`));
  await click('Purchases & stock in');await waitFor("Boolean([...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='+ New purchase'))");await click('+ New purchase');await waitFor("Boolean(document.querySelector('[role=dialog] .search-select input'))");assert.ok(await js("document.querySelector('[role=dialog]').innerText.includes('GST rate (%)')"));await js("document.querySelector('[aria-label=\"Close dialog\"]').click()");
  const bills=(await call('/invoices')).data;
  if(bills.length){const printed=await call(`/invoices/${bills[0].id}/print?paper=A5&language=en&color=bw`);assert.ok(printed.data.includes('class="monochrome"'));assert.ok(!printed.data.includes('class="signing-box"'));assert.ok(!printed.data.includes('footer-approval'));}
  const accounts=(await call('/shop/credit-accounts')).data;const activeInstallments=bills.filter(b=>b.installment_plan_id || b.sale_type==='installment' || b.emi_id);for(const bill of activeInstallments)assert.ok(!accounts.some(c=>c.invoices.some(i=>i.id===bill.id)));
  const financed=bills.find(b=>b.installment_plan_id);
  if(financed){const printed=(await call(`/invoices/${financed.id}/print?paper=A5&language=en&color=bw`)).data;for(const text of ['class="installment-summary"','Number of EMIs','Monthly EMI','EMI start date','EMI finish date'])assert.ok(printed.includes(text),text);assert.ok(!printed.includes('Shop Installments'));assert.ok(!printed.match(/<tbody>([\s\S]*?)<\/tbody>/)[1].includes('Installment file charge'));}
  assert.ok(!await js("[...document.querySelectorAll('.shop-sidebar button')].some(b=>b.textContent.trim()==='Sign out')"));
  await click('Shop & bill settings');await waitFor("Boolean([...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Sign out'))");
  const manifest=await (await fetch(baseURL+'/shopsuite-app.json')).json();assert.equal(manifest.version,require('../package.json').version);
  console.log(`PASS: published ${manifest.version}; live invoice/estimate customer search, new customer fields, purchase search/GST, original footer, black-and-white print, Settings sign out and ${resolved} existing installment locations. No business records changed.`);return;
 }
 if(process.env.SHOPSUITE_VERIFY_EMI_ONLY==='1'){
  const plans=(await call('/emis')).data,people=(await call('/customers')).data;
  await click('Installment plans');await waitFor("Boolean(document.querySelector('input[placeholder^=\"Search customer\"]'))");
  const example=plans.find(p=>people.find(c=>c.id===p.customer_id)?.address);
  if(example){
   const q=people.find(c=>c.id===example.customer_id).address.toUpperCase();
   await js("document.querySelector('input[placeholder^=\"Search customer\"]').focus()");await win.webContents.insertText(q);await new Promise(r=>setTimeout(r,300));
   const expected=plans.filter(p=>{const c=people.find(c=>c.id===p.customer_id);return [p.customer_name,p.product_name,p.subscription_id,p.plan_id,p.city,c?.address,c?.mobile].some(v=>String(v||'').toLowerCase().includes(q.toLowerCase().trim()));}).length;
   assert.equal(await js("document.querySelectorAll('tbody tr').length"),expected,'Customer address search failed');assert.ok(expected>0);
   await js("document.querySelector('input[placeholder^=\"Search customer\"]').select()");await win.webContents.insertText('');
  }
  await click('New plan');await waitFor("Boolean(document.querySelector('[aria-label=\"City / village\"]'))");assert.equal(await js("document.querySelector('[aria-label=\"City / village\"]').value"),'');await click('Cancel');
  if(plans.length){await waitFor("Boolean(document.querySelector('tbody tr'))");await js("document.querySelector('tbody tr td:last-child button').click()");await waitFor("Boolean(document.querySelector('[aria-label=\"City / village\"]'))");await click('Cancel');assert.ok(await js("[...document.querySelectorAll('th')].some(t=>t.textContent==='City / village')"));}
  console.log('PASS: installment city field is available in create/edit, city column is displayed, and existing customer addresses are searchable without saving or modifying business records.');return;
 }
 await click('Sales & invoices');await waitFor("Boolean([...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='New invoice'))");
 for(const width of [1440,390]){
  win.setSize(width,900);
  for(const entry of ['New invoice','One Time Invoice']){
   await click(entry);await waitFor("Boolean(document.querySelector('.shop-editor-page'))");
   const layout=await js("(()=>{const p=document.querySelector('.shop-page'),e=document.querySelector('.shop-editor-page');return {page:p.clientWidth,editor:e.getBoundingClientRect().width,dialog:!!document.querySelector('[role=dialog]'),list:!!document.querySelector('.shop-table'),protected:e.dataset.editing,overflow:p.scrollWidth-p.clientWidth};})()");
   assert.equal(layout.dialog,false);assert.equal(layout.list,false);assert.equal(layout.protected,'true');assert.ok(Math.abs(layout.page-layout.editor)<1);assert.ok(layout.overflow<2,'Editor overflows at '+width);
   assert.ok(await js("Boolean(document.querySelector('[aria-label=\"Item 1 details / warranty\"]'))"));
   const controls=await js("(()=>{const p=document.querySelector('.shop-page').getBoundingClientRect(),buttons=[...document.querySelectorAll('.shop-editor-page .shop-modal-footer button')];return buttons.every(b=>b.getBoundingClientRect().bottom<=p.bottom);})()");assert.ok(controls,'Save controls are clipped at '+width);
   await new Promise(r=>setTimeout(r,250));
   fs.writeFileSync(path.join(root,'.test-data',`full-page-editor-${width}.png`),(await win.capturePage()).toPNG());
   await click('Cancel');await waitFor("Boolean(document.querySelector('.shop-table'))");
  }
 }
 const sidebarLabels=await js("[...document.querySelectorAll('.shop-sidebar button')].map(b=>b.textContent.trim())");
 const estimateLabel=sidebarLabels.find(t=>/estimate|quotation/i.test(t));assert.ok(estimateLabel);await click(estimateLabel);await waitFor("Boolean(document.querySelector('.shop-table tbody tr'))");
 await js("[...document.querySelectorAll('.shop-table button')].find(b=>b.textContent.trim()==='Edit'&&!b.disabled).click()");await waitFor("Boolean(document.querySelector('.shop-editor-page'))");assert.ok(await js("document.querySelector('.shop-editor-page h1').textContent.startsWith('Edit estimate')"));await click('Back to estimates');await waitFor("Boolean(document.querySelector('.shop-table'))");
 console.log('PASS: desktop/mobile invoices and One Time Invoice use full workspace without dialogs or horizontal overflow; estimate editing and back/cancel preserve existing flows.');
 if(process.env.SHOPSUITE_VERIFY_UI_ONLY==='1')return;

 assert.ok(Array.isArray((await call('/customers')).data));
 assert.ok(Array.isArray((await call('/products')).data));
 const settings=(await call('/shop/settings')).data;
 assert.equal(settings.name_gu,'શોપસ્યુટ');
 const customer=(await call('/customers')).data[0];assert.ok(customer);
 const oneTime=await win.webContents.executeJavaScript(`window.liveAPI({method:'post',url:'/invoices/one-time-print?paper=A5&language=gu',data:${JSON.stringify({number:'ONE-PREVIEW-CHECK',customer_id:customer.id,lines:[{description:'Print preview check',warranty_months:12,model_number:'MODEL-CHECK',product_number:'HIDDEN-CODE',quantity:1,rate:100} ]})},headers:{}}).then(r=>r.data)`);
 assert.ok(oneTime.includes('શોપસ્યુટ'));assert.ok(oneTime.includes('Warranty: 12 months'));assert.ok(oneTime.includes('Model no.: MODEL-CHECK'));assert.ok(!oneTime.includes('HIDDEN-CODE'));
 const estimate=(await call('/estimates')).data.find(e=>e.number==='EST-0001');assert.ok(estimate);const expectedItems=(estimate.original_lines||estimate.lines).length;
 for(const language of ['en','gu'])for(const paper of ['A4','A5']){
  const printed=await call(`/estimates/${estimate.id}/print?paper=${paper}&language=${language}`);assert.equal(printed.status,200);if(settings.gstin)assert.ok(printed.data.includes('GSTIN: '+settings.gstin),'GSTIN missing from estimate');
  await win.webContents.executeJavaScript(`(()=>{document.getElementById('live-print')?.remove();const f=document.createElement('iframe');f.id='live-print';f.srcdoc=${JSON.stringify(printed.data)};document.body.appendChild(f)})()`);
  let ready=false;for(let i=0;i<150;i++){ready=await win.webContents.executeJavaScript("Boolean(document.getElementById('live-print').contentWindow.printReady)");if(ready)break;await new Promise(r=>setTimeout(r,100));}assert.ok(ready,'Print layout not ready');
  const taglines=await js("[...document.getElementById('live-print').contentDocument.querySelectorAll('.tagline')].map(t=>({font:parseFloat(getComputedStyle(t).fontSize),height:t.getBoundingClientRect().height,line:parseFloat(getComputedStyle(t).lineHeight),overflow:t.scrollWidth-t.clientWidth,right:t.getBoundingClientRect().right,contact:t.closest('.header').querySelector('.contact').getBoundingClientRect().left}))");assert.ok(taglines.every(t=>t.height<=t.line+0.2&&t.overflow<=1&&t.right<t.contact),'Tagline wraps or overlaps contacts');console.log('Tagline:',language,paper,taglines[0].font.toFixed(1)+'px, one line');
  const joinedFooter=await win.webContents.executeJavaScript("(()=>{const d=document.getElementById('live-print').contentDocument,p=[...d.querySelectorAll('.page')].at(-1),payment=p.querySelector('.payment').getBoundingClientRect(),notes=p.querySelector('.bottom').getBoundingClientRect(),footer=p.querySelector('.footer').getBoundingClientRect();return {paymentGap:notes.top-payment.bottom,notesGap:footer.top-notes.bottom};})()");assert.ok(Math.abs(joinedFooter.paymentGap)<0.25&&Math.abs(joinedFooter.notesGap)<0.25,'Blank space splits the bank details, notes and page footer');
  const typography=await win.webContents.executeJavaScript("(()=>{const d=document.getElementById('live-print').contentDocument;return [...d.querySelectorAll('tbody td')].map(cell=>({font:parseFloat(getComputedStyle(cell).fontSize),top:parseFloat(getComputedStyle(cell).paddingTop),bottom:parseFloat(getComputedStyle(cell).paddingBottom),details:[...cell.querySelectorAll('.doc-line-detail,small')].map(e=>parseFloat(getComputedStyle(e).fontSize))}));})()");assert.ok(typography.length);assert.ok(typography.every(t=>t.font>=13&&t.top>=3&&t.bottom>=3&&t.details.every(n=>n>=11.5)),'Item text or padding shrank on a crowded page');
  const counts=await win.webContents.executeJavaScript("[...document.getElementById('live-print').contentDocument.querySelectorAll('.page')].map(p=>p.querySelectorAll('tbody tr').length)");assert.equal(counts.reduce((a,b)=>a+b,0),expectedItems,`${language} ${paper}`);assert.ok(counts.every(n=>n>0));console.log('Current estimate:',expectedItems,'items,',language,paper,'rows per page:',counts.join(','));
  const footerTails=await win.webContents.executeJavaScript("[...document.getElementById('live-print').contentDocument.querySelectorAll('.page')].map(p=>p.getBoundingClientRect().bottom-p.querySelector('.footer').getBoundingClientRect().bottom)");assert.ok(footerTails.every(t=>t>=0&&t<=3),'Footer is not anchored on every page');
  const gap=await win.webContents.executeJavaScript("(()=>{const d=document.getElementById('live-print').contentDocument,p=[...d.querySelectorAll('.page')].at(-1);return p.querySelector('.payment').getBoundingClientRect().top-p.querySelector('table').getBoundingClientRect().bottom;})()");assert.ok(gap>=0,'Item table overlaps the footer sections');
  const frozen=await win.webContents.executeJavaScript("(()=>{const d=document.getElementById('live-print').contentDocument.documentElement.cloneNode(true);d.querySelectorAll('script').forEach(s=>s.remove());return '<!doctype html>'+d.outerHTML;})()");
  const output=new BrowserWindow({show:false,webPreferences:{nodeIntegration:false,contextIsolation:true}});
  try{await output.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(frozen));await output.webContents.executeJavaScript('document.fonts.ready');const pdf=await output.webContents.printToPDF({preferCSSPageSize:true,printBackground:true,margins:{top:0,bottom:0,left:0,right:0}});assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,counts.length,'Printed page count differs from preview');fs.writeFileSync(path.join(root,'.test-data',`full-paper-${language}-${paper}.pdf`),pdf);}finally{output.destroy();}await verifyWindowsPrint(frozen,paper,counts.length,`current-${language}-${paper}`);
 }
 const cases=[...[1,6,10,12,15,18,19,20,21,24,26,27,40,80].map(count=>({count,paper:'A5',language:'gu'})),{count:80,paper:'A4',language:'gu'},{count:80,paper:'A4',language:'en'},{count:80,paper:'A5',language:'en'}];
 for(const {count,paper,language} of cases){
  const printed=await call(`/estimates/${estimate.id}/print?paper=${paper}&language=${language}`);
  await win.webContents.executeJavaScript(`(()=>{const d=new DOMParser().parseFromString(${JSON.stringify(printed.data)},'text/html');const body=d.querySelector('tbody'),source=[...body.children];body.replaceChildren();for(let i=0;i<${count};i++){const row=source[i%source.length].cloneNode(true);row.firstElementChild.textContent=String(i+1);body.appendChild(row);}const f=document.getElementById('live-print');f.srcdoc='<!doctype html>'+d.documentElement.outerHTML;})()`);
  await new Promise(r=>setTimeout(r,200));for(let i=0;i<150;i++){if(await win.webContents.executeJavaScript("Boolean(document.getElementById('live-print').contentWindow.printReady)"))break;await new Promise(r=>setTimeout(r,100));}
  const joinedFooter=await win.webContents.executeJavaScript("(()=>{const d=document.getElementById('live-print').contentDocument,p=[...d.querySelectorAll('.page')].at(-1),payment=p.querySelector('.payment').getBoundingClientRect(),notes=p.querySelector('.bottom').getBoundingClientRect(),footer=p.querySelector('.footer').getBoundingClientRect();return {paymentGap:notes.top-payment.bottom,notesGap:footer.top-notes.bottom};})()");assert.ok(Math.abs(joinedFooter.paymentGap)<0.25&&Math.abs(joinedFooter.notesGap)<0.25,'Blank space splits the bank details, notes and page footer');
  const typography=await win.webContents.executeJavaScript("(()=>{const d=document.getElementById('live-print').contentDocument;return [...d.querySelectorAll('tbody td')].map(cell=>({font:parseFloat(getComputedStyle(cell).fontSize),top:parseFloat(getComputedStyle(cell).paddingTop),bottom:parseFloat(getComputedStyle(cell).paddingBottom),details:[...cell.querySelectorAll('.doc-line-detail,small')].map(e=>parseFloat(getComputedStyle(e).fontSize))}));})()");assert.ok(typography.length);assert.ok(typography.every(t=>t.font>=13&&t.top>=3&&t.bottom>=3&&t.details.every(n=>n>=11.5)),'Item text or padding shrank on a crowded page');
  const layout=await win.webContents.executeJavaScript("(()=>{const d=document.getElementById('live-print').contentDocument,p=[...d.querySelectorAll('.page')];return {heights:p.map(p=>p.getBoundingClientRect().height),counts:p.map(p=>p.querySelectorAll('tbody tr').length),numbers:[...d.querySelectorAll('tbody tr')].map(r=>Number(r.firstElementChild.textContent)),tails:p.map(p=>p.getBoundingClientRect().bottom-p.querySelector('.footer').getBoundingClientRect().bottom),continuationGaps:p.slice(0,-1).map(p=>p.querySelector('.bottom').getBoundingClientRect().top-p.querySelector('table').getBoundingClientRect().bottom),spacing:p.map(p=>({extra:parseFloat(p.style.getPropertyValue('--row-space'))||0,paddings:[...p.querySelectorAll('tbody tr')].map(r=>parseFloat(getComputedStyle(r.firstElementChild).paddingTop))})),gap:p.at(-1).querySelector('.payment').getBoundingClientRect().top-p.at(-1).querySelector('table').getBoundingClientRect().bottom};})()");assert.equal(layout.counts.reduce((a,b)=>a+b,0),count);assert.ok(layout.counts.every(n=>n>0));assert.deepEqual(layout.numbers,Array.from({length:count},(_,i)=>i+1));assert.ok(layout.gap>=0,'Item table overlaps the footer sections');assert.ok(layout.heights.every(h=>Math.abs(h-layout.heights[0])<0.1),'Continuation page sizes differ');assert.ok(layout.tails.every(t=>t>=0&&t<=3),'Footer is above the page bottom');assert.ok(layout.continuationGaps.every(g=>g>=7.5&&g<=12),'Spare space remains below the item table');for(const sheet of layout.spacing.slice(0,-1))assert.ok(sheet.paddings.every(n=>Math.abs(n-sheet.paddings[0])<0.02),'Row padding is uneven');assert.equal(layout.spacing.at(-1).extra,0,'Last page was stretched');console.log('Pagination check:',count,language,paper,'items, rows per page:',layout.counts.join(','),'footer gap:',layout.gap,'extra row padding:',layout.spacing.map(p=>p.extra.toFixed(2)).join(','));if(count<=21||count===80){const frozen=await win.webContents.executeJavaScript("(()=>{const d=document.getElementById('live-print').contentDocument.documentElement.cloneNode(true);d.querySelectorAll('script').forEach(s=>s.remove());return '<!doctype html>'+d.outerHTML;})()");const output=new BrowserWindow({show:false,webPreferences:{nodeIntegration:false,contextIsolation:true}});try{await output.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(frozen));await output.webContents.executeJavaScript('document.fonts.ready');const pdf=await output.webContents.printToPDF({preferCSSPageSize:true,printBackground:true});assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,layout.counts.length,'Printed page count differs from preview: '+count+' '+language+' '+paper);fs.writeFileSync(path.join(root,'.test-data',count===80?`continuation-80-${language}-${paper}.pdf`:`print-count-${count}-${language}-${paper}.pdf`),pdf);}finally{output.destroy();}await verifyWindowsPrint(frozen,paper,layout.counts.length,`${count}-${language}-${paper}`);}
 }
 let baselineCounts;
 const mobilePrinted=await call(`/estimates/${estimate.id}/print?paper=A5&language=gu`);
 for(const mobile of [false,true])for(const zoom of [1,1.25]){
  if(mobile)win.webContents.enableDeviceEmulation({screenPosition:'mobile',screenSize:{width:412,height:915},viewPosition:{x:0,y:0},deviceScaleFactor:2.625,viewSize:{width:412,height:915},scale:1});
  else win.webContents.disableDeviceEmulation();
  win.webContents.setZoomFactor(zoom);
  await win.webContents.executeJavaScript(`(()=>{const d=new DOMParser().parseFromString(${JSON.stringify(mobilePrinted.data)},'text/html');const body=d.querySelector('tbody'),rows=[...body.children];body.replaceChildren();for(let i=0;i<20;i++){const row=rows[i%rows.length].cloneNode(true);row.firstElementChild.textContent=String(i+1);body.appendChild(row);}const f=document.getElementById('live-print');f.style.width=String(${mobile?390:640})+'px';f.srcdoc='<!doctype html>'+d.documentElement.outerHTML;})()`);
  await new Promise(r=>setTimeout(r,200));let ready=false;for(let i=0;i<150;i++){ready=await win.webContents.executeJavaScript("Boolean(document.getElementById('live-print').contentWindow.printReady)");if(ready)break;await new Promise(r=>setTimeout(r,100));}assert.ok(ready);
  const joinedFooter=await win.webContents.executeJavaScript("(()=>{const d=document.getElementById('live-print').contentDocument,p=[...d.querySelectorAll('.page')].at(-1),payment=p.querySelector('.payment').getBoundingClientRect(),notes=p.querySelector('.bottom').getBoundingClientRect(),footer=p.querySelector('.footer').getBoundingClientRect();return {paymentGap:notes.top-payment.bottom,notesGap:footer.top-notes.bottom};})()");assert.ok(Math.abs(joinedFooter.paymentGap)<0.25&&Math.abs(joinedFooter.notesGap)<0.25,'Blank space splits the bank details, notes and page footer');
  const typography=await win.webContents.executeJavaScript("(()=>{const d=document.getElementById('live-print').contentDocument;return [...d.querySelectorAll('tbody td')].map(cell=>({font:parseFloat(getComputedStyle(cell).fontSize),top:parseFloat(getComputedStyle(cell).paddingTop),bottom:parseFloat(getComputedStyle(cell).paddingBottom),details:[...cell.querySelectorAll('.doc-line-detail,small')].map(e=>parseFloat(getComputedStyle(e).fontSize))}));})()");assert.ok(typography.length);assert.ok(typography.every(t=>t.font>=13&&t.top>=3&&t.bottom>=3&&t.details.every(n=>n>=11.5)),'Item text or padding shrank on a crowded page');
  const counts=await win.webContents.executeJavaScript("[...document.getElementById('live-print').contentDocument.querySelectorAll('.page')].map(p=>p.querySelectorAll('tbody tr').length)");assert.equal(counts.reduce((a,b)=>a+b,0),20);if(!mobile&&zoom===1)baselineCounts=counts;else assert.deepEqual(counts,baselineCounts,'Readable item layout changed with mobile text sizing or zoom');
  console.log('PASS: readable 20-item A5 layout;',mobile?'mobile':'desktop','zoom',zoom);
 }
 win.webContents.disableDeviceEmulation();win.webContents.setZoomFactor(1);
 const invoice=(await call('/invoices')).data[0];if(invoice){for(const language of ['en','gu']){const printed=await call(`/invoices/${invoice.id}/print?paper=A5&language=${language}`);if(settings.gstin)assert.ok(printed.data.includes('GSTIN: '+settings.gstin),'GSTIN missing from invoice');}}
 await win.reload();let text='';for(let i=0;i<150;i++){text=await win.webContents.executeJavaScript('document.body.innerText');if(text.length>100&&!text.includes('Connecting to ShopSuite'))break;await new Promise(r=>setTimeout(r,200));}assert.ok(!text.includes('Welcome to your shop'),'Saved login did not restore');assert.ok(text.length>100);
 const manifest=await (await fetch(baseURL+'/shopsuite-app.json')).json();assert.equal(manifest.version,require('../package.json').version);
 // Simulate a newly published layout while an invoice draft is open.
 await win.webContents.executeJavaScript(`(()=>{const f=document.createElement('form');f.id='pending-edit-check';document.body.appendChild(f);window.releaseDraftMarker='kept';const realFetch=window.fetch;window.fetch=(input,options)=>String(input).includes('/shopsuite-app.json')?Promise.resolve(new Response(JSON.stringify({mode:'firebase-free',buildId:'next-layout-test'}),{status:200,headers:{'Content-Type':'application/json'}})):realFetch(input,options);window.dispatchEvent(new Event('focus'));})()`);
 await new Promise(r=>setTimeout(r,600));
 assert.equal(await win.webContents.executeJavaScript('window.releaseDraftMarker'),'kept','Release update interrupted an editor');
 const reloaded=new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('Published layout did not refresh after editing')),15000);win.webContents.once('did-finish-load',()=>{clearTimeout(timeout);resolve();});});
 await win.webContents.executeJavaScript("document.getElementById('pending-edit-check').remove()");await reloaded;
 assert.equal(await win.webContents.executeJavaScript('window.releaseDraftMarker'),undefined,'Old layout remains in memory');
 console.log('PASS: layout updates wait for editing to finish, then reload automatically.');
 console.log('PASS: live Firebase owner access, saved login, English/Gujarati A4/A5 prints, bank/QR/totals/notes and page footers grouped at the bottom, and 1-80 item pagination with readable 13px items, padded rows, matching preview/PDF/Windows print page counts and automatic continuation spacing. No business records changed.');
}
app.whenReady().then(run).catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>{win?.destroy();localServer?.close();app.exit(process.exitCode||0)});
