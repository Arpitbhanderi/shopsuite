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
// Discounts have their own optional column; bill discounts stay in the totals.
for(const kind of ['invoices','estimates'])for(const scenario of ['none','items','bill']){
const r=await fetch(`${base}/${kind}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({discount:scenario==='bill'?25:0,lines:[{description:'Discounted light',quantity:1,rate:450,discount:scenario==='items'?10:0},{description:'Full price wire',quantity:2,rate:40,discount:0}]})});const doc=await r.json();assert.ok(doc.id,JSON.stringify(doc));
for(const paper of ['A4','A5'])for(const language of ['en','gu']){
await loadPrint(`${base}/${kind}/${doc.id}/print?paper=${paper}&language=${language}`);
const result=await win.webContents.executeJavaScript(`(()=>{const table=document.querySelector('table');return {headers:[...table.querySelectorAll('th')].map(c=>c.textContent),rows:[...table.querySelectorAll('tbody tr')].map(r=>[...r.cells].map(c=>c.textContent)),summary:document.querySelector('.totals').innerText,fits:[...document.querySelectorAll('.page')].every(p=>p.scrollHeight<=p.clientHeight+2)};})()`);
assert.equal(result.headers.length,scenario==='items'?6:5);assert.ok(result.rows.every(row=>row.length===result.headers.length));assert.ok(!result.rows[0][1].includes('Discount:'));assert.ok(result.fits,JSON.stringify(result));
if(scenario==='items'){assert.equal(result.headers[4],language==='en'?'Discount':'ડિસ્કાઉન્ટ');assert.equal(result.rows[0][4],'10.00');assert.equal(result.rows[1][4],'');assert.equal(result.rows[0][5],'440.00');}
assert.equal(result.summary.includes('Bill discount:'),scenario==='bill');
if(kind==='invoices'&&paper==='A5'&&language==='gu')writeFileSync(path.join(__dirname,`../.test-data/discount-${scenario}.png`),(await win.webContents.capturePage()).toPNG());
}console.log(kind,scenario,'discount layout OK');}
win.destroy();server.close();app.exit(0);
}catch(e){console.error(e);server?.close();app.exit(1);}});
