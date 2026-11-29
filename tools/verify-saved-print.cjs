const {app,BrowserWindow}=require('electron');
const {readFileSync,mkdtempSync,writeFileSync}=require('fs');
const path=require('path'),os=require('os'),assert=require('assert/strict');
const source=JSON.parse(readFileSync(path.join(process.env.APPDATA,'EMI Manager','emi-data.json'),'utf8'));
process.env.EMI_DATA_DIR=mkdtempSync(path.join(os.tmpdir(),'shopsuite-saved-print-'));
app.whenReady().then(async()=>{let server;try{
const local=await import('../backend/dist/db/localdb.js');local.replaceStore(source);
const {default:api}=await import('../backend/dist/app.js');server=api.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
const base=`http://127.0.0.1:${server.address().port}/api`;
const estimate=Object.values(source.estimates).find(e=>e.number==='EST-0001');assert.ok(estimate);
const win=new BrowserWindow({show:false,width:1000,height:1000,webPreferences:{offscreen:true}});
async function loadPrint(url){await win.loadURL(url);await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const deadline=Date.now()+10000;function check(){if(window.printReady)return resolve();if(Date.now()>deadline)return reject(new Error('Print pagination timed out'));setTimeout(check,20);}check();})`);}
for(const paper of ['A4','A5'])for(const language of ['en','gu']){
await loadPrint(`${base}/estimates/${estimate.id}/print?paper=${paper}&language=${language}`);
await win.webContents.executeJavaScript('document.fonts.ready.then(()=>Promise.all(Array.from(document.images).map(i=>i.decode().catch(()=>{}))))');
const metrics=await win.webContents.executeJavaScript(`(()=>{const pages=[...document.querySelectorAll('.page')];return {pages:pages.length,items:pages.map(p=>p.querySelectorAll('tbody tr').length),heights:pages.map(p=>[...p.children].map(c=>[c.className,c.getBoundingClientRect().height])),fits:pages.every(p=>p.scrollHeight<=p.clientHeight+2&&p.querySelector('table').offsetHeight<=p.querySelector('.table-section').clientHeight+1)};})()`);
console.log(paper,language,JSON.stringify(metrics));
writeFileSync(path.join(__dirname,`../.test-data/saved-${paper}-${language}.png`),(await win.webContents.capturePage()).toPNG());
const pdf=await win.webContents.printToPDF({preferCSSPageSize:true,printBackground:true});writeFileSync(path.join(__dirname,`../.test-data/saved-${paper}-${language}.pdf`),pdf);assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length,1,'Physical PDF must have one page');
assert.equal(metrics.pages,1,'Saved 13-item estimate should fit one page');assert.equal(metrics.items[0],estimate.lines.length);assert.ok(metrics.fits);
}
win.destroy();server.close();app.exit(0);
}catch(e){console.error(e);server?.close();app.exit(1);}});
