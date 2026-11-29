const {app,BrowserWindow}=require('electron');
const {mkdtempSync,writeFileSync,mkdirSync}=require('fs');
const os=require('os'),path=require('path'),assert=require('assert/strict');
process.env.EMI_DATA_DIR=mkdtempSync(path.join(os.tmpdir(),'shopsuite-print-'));
app.setPath('userData',process.env.EMI_DATA_DIR);
app.whenReady().then(async()=>{let server;try{
const api=(await import('../backend/dist/app.js')).default;
server=api.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base=`http://127.0.0.1:${server.address().port}/api`;
const qr='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1cAAAAASUVORK5CYII=';
const saved=await fetch(`${base}/shop/settings`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({payment_qr:qr})});assert.equal(saved.status,200);assert.equal((await (await fetch(`${base}/shop/settings`)).json()).payment_qr,qr);
const win=new BrowserWindow({show:false,width:1000,height:900,webPreferences:{offscreen:true}});
async function loadPrint(url){await win.loadURL(url);await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const deadline=Date.now()+10000;function check(){if(window.printReady)return resolve();if(Date.now()>deadline)return reject(new Error('Print pagination timed out'));setTimeout(check,20);}check();})`);}
for(const kind of ['invoices','estimates']){
const response=await fetch(`${base}/${kind}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:kind==='estimates'?'Quotation':'Invoice',lines:Array.from({length:65},(_,i)=>({description:`Product ${i+1} with wrapped description and model details`,quantity:1,rate:100,gst_rate:18,discount:0}))})});
const doc=await response.json();assert.ok(doc.id,JSON.stringify(doc));
for(const paper of ['A4','A5'])for(const language of ['en','gu']){
await loadPrint(`${base}/${kind}/${doc.id}/print?paper=${paper}&language=${language}`);
if(language==='en'){const visible=await win.webContents.executeJavaScript('document.body.innerText');assert.ok(visible.includes('Opposite Bus Station'));assert.ok(!/[\u0A80-\u0AFF]/.test(visible));assert.ok(visible.includes('Electronics & Electric Items Sales & Service'));}
const result=await win.webContents.executeJavaScript(`(()=>{const pages=[...document.querySelectorAll('.page')];return {ready:window.printReady,count:pages.length,rows:[...document.querySelectorAll('tbody tr')].map(r=>r.cells[0].textContent),fits:pages.every(p=>p.scrollHeight<=p.clientHeight+2&&p.querySelector('table').offsetHeight<=p.querySelector('.table-section').clientHeight+1),title:document.title};})()`);
assert.ok((await win.webContents.executeJavaScript('document.body.innerText')).includes('000000000000'));assert.ok((await win.webContents.executeJavaScript('document.body.innerText')).includes('DEMO0000000'));assert.equal(await win.webContents.executeJavaScript('document.querySelector(".qr-box img").getAttribute("src")'),qr);assert.ok(result.ready);assert.ok(result.count>1);assert.ok(await win.webContents.executeJavaScript('document.querySelector(".page tbody").children.length>1'));assert.ok(await win.webContents.executeJavaScript('Array.from(document.querySelectorAll(".page")).every(p=>p.querySelector("tbody").children.length>0)'));assert.ok(result.fits,JSON.stringify(result));assert.deepEqual(result.rows,Array.from({length:65},(_,i)=>String(i+1)));
writeFileSync(path.join(__dirname,'../.test-data/print-preview.png'),(await win.webContents.capturePage()).toPNG());const pdf=await win.webContents.printToPDF({preferCSSPageSize:true,printBackground:true});
const out=path.join(__dirname,'../.test-data/print-review');mkdirSync(out,{recursive:true});writeFileSync(path.join(out,`${kind}-${paper}-${language}.pdf`),pdf);
console.log(kind,paper,language,result.count,'pages OK');
}
}
for(const [kind,title,label] of [['invoices','Invoice','Invoice no.'],['estimates','Estimate','Estimate no.'],['estimates','Quotation','Quotation no.']]){
const r=await fetch(`${base}/${kind}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title,customer_name:'Test Customer',customer_mobile:'9000000123',customer_address:'Demo Town',terms:'Warranty as per manufacturer policy. Please retain this bill.',lines:[{description:'Switch socket combined',quantity:5,rate:250,discount:0}]})});const doc=await r.json();await loadPrint(`${base}/${kind}/${doc.id}/print?language=en&paper=A5`);assert.ok((await win.webContents.executeJavaScript('document.body.innerText')).includes(label));assert.equal(await win.webContents.executeJavaScript('getComputedStyle(document.querySelector(".customer-address")).fontWeight'),'700');writeFileSync(path.join(__dirname,`../.test-data/short-${title}.png`),(await win.webContents.capturePage()).toPNG());}
const eleven=await fetch(`${base}/invoices`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customer_name:'Test Customer',customer_mobile:'9000000123',customer_address:'Demo Town',terms:'Warranty as per manufacturer policy. Please retain this bill.',lines:['6A/16A Switch Socket Combined With Fuse, Indicator & Junction Box','6A/16A Switch Socket Combined With Fuse, Indicator & Junction Box','6A/16A Switch Socket Combined With Fuse, Indicator & Junction Box','Bush TV','PVC Casing Patti 32mm','Jainex One Way Switch 6A','Jainex Adapter','3 Modular Plate (Plastic Face Plate)','Socket-6A','8 Modular Plate (Plastic Face Plate)','PVC T-Joint'].map(description=>({description,quantity:1,rate:100,discount:0}))})});
const sample=await eleven.json();
for(const paper of ['A4','A5'])for(const language of ['en','gu']){
await loadPrint(`${base}/invoices/${sample.id}/print?paper=${paper}&language=${language}`);
const metrics=await win.webContents.executeJavaScript(`(()=>{const p=document.querySelector('.page');return {pages:document.querySelectorAll('.page').length,rows:p.querySelectorAll('tbody tr').length,table:p.querySelector('table').offsetHeight,space:p.querySelector('.table-section').clientHeight,overflow:p.scrollHeight-p.clientHeight};})()`);
assert.equal(metrics.pages,1,JSON.stringify(metrics));assert.equal(await win.webContents.executeJavaScript('document.querySelectorAll("tbody tr").length'),11);assert.ok(metrics.table<=metrics.space+1,JSON.stringify(metrics));assert.ok(metrics.overflow<=2,JSON.stringify(metrics));
writeFileSync(path.join(__dirname,`../.test-data/eleven-${paper}-${language}.png`),(await win.webContents.capturePage()).toPNG());
writeFileSync(path.join(__dirname,`../.test-data/eleven-${paper}-${language}.pdf`),await win.webContents.printToPDF({preferCSSPageSize:true,printBackground:true}));
console.log('11 items',paper,language,metrics.pages+' pages OK');}
// Check boundary counts so the final-page adjustment cannot drain page one.
for(const count of [12,13,14,15,16,17,18,19,20]){
const r=await fetch(`${base}/estimates`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'Quotation',customer_name:'Test Customer',customer_address:'Demo Town',terms:'Warranty as per manufacturer policy. Please retain this bill.',lines:Array.from({length:count},(_,i)=>({description:i===0?'6A/16A Switch Socket Combined With Fuse, Indicator & Junction Box':'Item '+(i+1),quantity:1,rate:100,discount:0}))})});const doc=await r.json();await loadPrint(`${base}/estimates/${doc.id}/print?paper=A5&language=gu`);
const distribution=await win.webContents.executeJavaScript('Array.from(document.querySelectorAll(".page")).map(p=>p.querySelectorAll("tbody tr").length)');assert.equal(distribution.reduce((n,v)=>n+v,0),count);assert.ok(distribution.every(n=>n>0));assert.ok(distribution[0]>1,JSON.stringify(distribution));if(distribution.length===2)assert.ok(distribution[0]>=distribution[1],JSON.stringify(distribution));console.log(count+' items: '+distribution.join(', '));}
win.destroy();server.close();app.exit(0);
}catch(e){console.error(e);server?.close();app.exit(1);}});
