const {app,BrowserWindow}=require('electron');
const assert=require('assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
process.env.EMI_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-khata-'));app.setPath('userData',process.env.EMI_DATA_DIR);
let win,server;
app.whenReady().then(async()=>{try{
 const api=(await import('../backend/dist/app.js')).default,{addDoc}=await import('../backend/dist/db/localdb.js');
 for(const id of ['due','overdue','paid','cash','installment','empty'])await addDoc('customers',{id,name:'Customer '+id,mobile:'9876543210',city:id==='overdue'?'Demo Town':'Other city'});
 const bill=async(id,customer_id,sale_type,total,paid_amount,due_date='')=>addDoc('invoices',{id,customer_id,customer_name:'Customer '+customer_id,number:id,sale_type,total,paid_amount,remaining_amount:total-paid_amount,due_date,lines:[],created_at:new Date()});
 await bill('CDS-0001','due','credit',100,20,'2099-01-01');await bill('CDS-0002','overdue','credit',200,50,'2000-01-01');await bill('CDS-0003','paid','credit',300,300,'2000-01-01');await bill('INV-0001','cash','cash',500,500);await bill('INV-0002','installment','installment',500,10);await bill('INV-0003','due','cash',999,999);
 server=api.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const base=`http://127.0.0.1:${server.address().port}`;
 const accounts=await (await fetch(base+'/api/shop/credit-accounts')).json();assert.equal(accounts.find(c=>c.id==='due').total,100);assert.equal(accounts.find(c=>c.id==='due').balance,80);assert.equal(accounts.find(c=>c.id==='cash').invoices.length,0);assert.equal(accounts.find(c=>c.id==='installment').invoices.length,0);
 win=new BrowserWindow({show:false,width:1300,height:950,webPreferences:{backgroundThrottling:false}});const js=code=>win.webContents.executeJavaScript(code,true);
 const wait=async code=>{const end=Date.now()+15000;while(Date.now()<end){if(await js(code))return;await new Promise(r=>setTimeout(r,50));}throw Error('Timeout: '+code);};
 await win.loadURL(base);await wait("document.querySelector('.shop-sidebar')");await js("[...document.querySelectorAll('.shop-sidebar button')].find(b=>b.textContent.includes('Credit accounts')).click();void 0;");await wait("document.querySelector('[aria-label=\"Filter records\"]')?.value==='khata' && document.querySelectorAll('.shop-table tbody tr').length===3");
 for(const [value,count] of [['due',2],['overdue',1],['paid',1],['none',3],['all',6],['khata',3]]){
  await js(`(()=>{const select=document.querySelector('[aria-label="Filter records"]');select.value=${JSON.stringify(value)};select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(`document.querySelectorAll('.shop-table tbody tr').length===${count}`);
 }
 await js("(()=>{const input=document.querySelector('[aria-label=\"Search records\"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Demo Town');input.dispatchEvent(new Event('input',{bubbles:true}));})()");await wait("document.querySelectorAll('.shop-table tbody tr').length===1");assert.ok(await js("document.querySelector('.shop-table tbody').innerText.includes('Customer overdue')"));
 await js("[...document.querySelectorAll('button')].find(b=>b.textContent==='Reset filters').click();void 0;");await wait("document.querySelectorAll('.shop-table tbody tr').length===3");
 console.log('PASS: default Khata customers, balance due, overdue, settled, no transactions, all customers, city search, reset and credit-only account totals.');win.destroy();server.close();app.exit(0);
}catch(error){console.error(error);win?.destroy();server?.close();app.exit(1);}});
