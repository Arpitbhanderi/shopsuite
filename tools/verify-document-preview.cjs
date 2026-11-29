const {app,BrowserWindow}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
process.env.EMI_DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-draft-preview-'));
process.env.AUTH_REQUIRED='0';
app.setPath('userData',path.join(process.env.EMI_DATA_DIR,'profile'));app.disableHardwareAcceleration();
let win,server;
app.whenReady().then(async()=>{try{
 const api=(await import('../backend/dist/app.js')).default;
 server=api.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 const base=`http://127.0.0.1:${server.address().port}`;
 const request=async(route,data)=>{const response=await fetch(base+'/api'+route,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{});assert.ok(response.ok,await response.clone().text());return response.headers.get('content-type').includes('json')?response.json():response.text();};
 const customer=await request('/customers',{name:'Preview customer',mobile:'9876543210',gstin:'24TEST1234A1Z5'});
 const product=await request('/products',{name:'Preview item',price:118,cost_price:50,stock:10,gst_rate:18});
 for(const kind of ['invoices','estimates'])for(const inclusive of [true,false])for(const gst_type of ['unspecified','cgst_sgst','igst']){
  const draft={number:`PREVIEW-${kind}-${inclusive}-${gst_type}`,customer_id:customer.id,gst_type,initial_payment:0,discount:10,lines:[{product_id:product.id,description:'Preview item',quantity:1,rate:118,discount:0,gst_rate:18,price_includes_gst:inclusive}]};
  const shown=await request(`/${kind}/preview?language=en`,{...draft,show_gst_details:true});
  const hidden=await request(`/${kind}/preview?language=en`,{...draft,show_gst_details:false});
  assert.ok(shown.includes('Taxable Value'));assert.ok(shown.includes('Total Tax:'));
  assert.ok(!hidden.includes('Taxable Value'));assert.ok(!hidden.includes('Total Tax:'));assert.ok(!hidden.includes('GST 18%:'));
  assert.ok(shown.includes(customer.gstin));assert.ok(hidden.includes(customer.gstin));
  const saved=await request(`/${kind}`,{...draft,show_gst_details:false});assert.equal(saved.show_gst_details,false);
  assert.ok(hidden.includes(saved.total.toFixed(2)));assert.ok(!((await request(`/${kind}/${saved.id}/print?language=en`)).includes('Total Tax:')));
  const updated=await fetch(`${base}/api/${kind}/${saved.id}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({show_gst_details:true})});assert.ok(updated.ok);assert.equal((await updated.json()).show_gst_details,true);
  assert.ok((await request(`/${kind}/${saved.id}/print?language=en`)).includes('Total Tax:'));
 }
 const beforeInvoices=await request('/invoices'),beforeEstimates=await request('/estimates'),beforeProducts=await request('/products');
 const installment=await request('/invoices/preview?language=en',{number:'DRAFT-EMI',customer_id:customer.id,sale_type:'installment',initial_payment:10,installment_file_charge:25,installment_count:8,installment_day:5,installment_start_date:'2026-11-05',lines:[{description:'Installment item',quantity:1,rate:118,gst_rate:18,price_includes_gst:true}],show_gst_details:true});
 assert.ok(installment.includes('Installment plan'));assert.ok(installment.includes('143.00'));assert.ok(installment.includes('Number of EMIs'));
 win=new BrowserWindow({show:false,width:1360,height:1000,webPreferences:{offscreen:true,backgroundThrottling:false}});
 const js=code=>win.webContents.executeJavaScript(code,true);
 const wait=async code=>{const end=Date.now()+15000;while(Date.now()<end){if(await js(code))return;await new Promise(r=>setTimeout(r,50));}throw Error('Timeout: '+code);};
 const click=text=>js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing button: '+${JSON.stringify(text)});b.click();})()`);
 const input=(label,value)=>js(`(()=>{const e=document.querySelector('input[aria-label="${label}"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(String(value))});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 await win.loadURL(base);await wait("document.querySelector('.shop-sidebar')");
 for(const [nav,button] of [['Sales & invoices','New invoice'],['Estimates & quotations','New estimate']]){
  await click(nav);await wait(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${JSON.stringify(button)})`);await click(button);
  await wait("document.querySelector('[aria-label=\"Item 1 description\"]')");await input('Item 1 description','Unsaved preview item');await input('Item 1 rate',118);
  await js(`(()=>{const labels=[...document.querySelectorAll('label')];const rate=labels.find(l=>l.textContent==='GST rate (%)').querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(rate,'18');rate.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('Preview');await wait("document.querySelector('iframe')?.contentWindow?.printReady");
  assert.ok(await js("document.querySelector('iframe').contentDocument.body.innerText.includes('Total Tax:')"));
  await js("document.querySelector('[aria-label=\"Close dialog\"]').click();void 0;");
  assert.equal(await js("document.querySelector('[aria-label=\"Item 1 description\"]').value"),'Unsaved preview item');
  await js("[...document.querySelectorAll('label')].find(l=>l.textContent==='Show GST amount details').querySelector('input').click();void 0;");
  await click('Preview');await wait("document.querySelector('iframe')?.contentWindow?.printReady");
  assert.ok(await js("!document.querySelector('iframe').contentDocument.body.innerText.includes('Total Tax:')"));
  await js("document.querySelector('[aria-label=\"Close dialog\"]').click();void 0;");await click('Cancel');
 }
 assert.deepEqual(await request('/invoices'),beforeInvoices);assert.deepEqual(await request('/estimates'),beforeEstimates);assert.deepEqual(await request('/products'),beforeProducts);assert.equal((await request('/emis')).length,0);
 console.log('PASS: unsaved invoice/estimate preview, edit retention, GST toggle with inclusive/exclusive prices and all splits, saved preference, GSTIN, installment totals, and no preview record/stock changes. Isolated data only.');
 win.destroy();server.close();app.exit(0);
}catch(error){console.error(error);win?.destroy();server?.close();app.exit(1);}});
