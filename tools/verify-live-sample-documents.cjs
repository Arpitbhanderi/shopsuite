const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-public-pdf-')));app.disableHardwareAcceleration();
app.whenReady().then(async()=>{let win;try{
 const report=JSON.parse(fs.readFileSync('.test-data/customer-messages/live-test.json','utf8'));
 win=new BrowserWindow({show:false,width:950,height:1100,webPreferences:{partition:'anonymous-pdf-check'}});
 for(let i=0;i<report.shares.length;i++){
  await win.loadURL(report.shares[i].url);
  await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const end=Date.now()+20000;const tick=()=>{const a=document.querySelector('#download');if(a&&!a.hidden&&document.querySelector('#preview canvas[data-ready=\"true\"]')&&a.download===${JSON.stringify(i===0?'sample-invoice.pdf':'sample-emi-receipt.pdf')})return resolve(true);if(Date.now()>end)return reject(Error(document.body.innerText));setTimeout(tick,100)};tick()})`);
  const pdf=await win.webContents.executeJavaScript(`fetch(document.querySelector('#download').href).then(r=>r.arrayBuffer()).then(b=>({bytes:b.byteLength,header:String.fromCharCode(...new Uint8Array(b).slice(0,5))}))`);
  assert.equal(pdf.header,'%PDF-');assert.equal(pdf.bytes,report.shares[i].bytes);assert.ok(pdf.bytes>10000);console.log(JSON.stringify({document:i===0?'invoice':'EMI receipt',anonymousDownload:true,...pdf}));
  win.setSize(390,844);await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');assert.ok(await win.webContents.executeJavaScript('document.documentElement.scrollWidth<=innerWidth+1'));fs.writeFileSync('.test-data/customer-messages/live-preview-'+i+'.png',(await win.webContents.capturePage()).toPNG());
 }
 win.destroy();app.exit(0);
}catch(e){console.error(e);win?.destroy();app.exit(1);}});
