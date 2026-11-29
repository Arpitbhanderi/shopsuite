const {app,BrowserWindow}=require('electron');
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'shopsuite-firebase-'));
app.setPath('userData',temp);
process.env.FIRESTORE_EMULATOR_HOST='127.0.0.1:8089';process.env.FIREBASE_AUTH_EMULATOR_HOST='127.0.0.1:9098';
process.env.GOOGLE_CLOUD_PROJECT='your-firebase-project';
const {initializeApp}=require('firebase-admin/app');const {getAuth}=require('firebase-admin/auth');const {getFirestore}=require('firebase-admin/firestore');const admin={auth:getAuth,firestore:getFirestore};initializeApp({projectId:process.env.GOOGLE_CLOUD_PROJECT});
const owner=JSON.parse(fs.readFileSync(path.join(__dirname,'../frontend/src/firebase/owner.json')));
const fixture=JSON.parse(fs.readFileSync(path.join(process.env.APPDATA,'EMI Manager','emi-data.json')));
const names=['customers','emis','payments','products','reminders','invoices','estimates','invoice_payments','purchases','stock_movements','repairs','shop_settings','sales_returns','expenses','cash_closings','supplier_payments'];
let windows=[];
async function run(){
 const cleared=await fetch('http://127.0.0.1:8089/emulator/v1/projects/your-firebase-project/databases/(default)/documents',{method:'DELETE'});assert.equal(cleared.status,200);
 const db=admin.firestore();
 const existing=await admin.auth().listUsers();for(const user of existing.users)await admin.auth().deleteUser(user.uid);
 await admin.auth().createUser({uid:owner.uid,email:'owner@test.example',password:'Firebase-Test-12345'});
 await db.collection('_spark_staff').doc(owner.uid).set({id:owner.uid,email:'owner@test.example',name:'Test Owner',role:'owner',active:true,version:1});
 const sequences={};
 const batch=db.batch();
 for(const name of names)for(const [id,data] of Object.entries(fixture[name]||{})){const value=JSON.parse(JSON.stringify(data));if(name==='invoices'||name==='estimates'){value._number_key=String(value.number).toLowerCase();const match=String(value.number).match(/^(.*)-(\d+)$/);if(match&&Number(match[2])<1000000){const key=name+':'+match[1];sequences[key]=Math.max(sequences[key]||0,Number(match[2]));}}batch.set(db.collection('_spark_shop').doc('main').collection(name).doc(id),value);}
 batch.set(db.collection('_spark_shop').doc('main'),{revision:0,updated_at:new Date().toISOString(),sequences});await batch.commit();
 async function windowFor(partition){const win=new BrowserWindow({show:false,width:390,height:844,webPreferences:{nodeIntegration:false,contextIsolation:true,partition}});windows.push(win);win.webContents.on('console-message',e=>{if(e.level==='error')console.log('Renderer:',e.message.slice(0,250));});await win.loadURL('http://localhost:3000/');await win.webContents.executeJavaScript("import('/src/services/api.ts').then(m=>{window.testAPI=m.default;})");return win;}
 const win=await windowFor('owner-'+path.basename(temp));
 const js=(target,code)=>target.webContents.executeJavaScript(code,true);
 const call=(target,method,url,body,id)=>js(target,`window.testAPI.request({method:${JSON.stringify(method)},url:${JSON.stringify(url)},data:${JSON.stringify(body||{})},headers:${JSON.stringify(id?{'X-Request-ID':id}:{})}}).then(r=>({status:r.status,data:r.data})).catch(e=>({status:e.response?.status,error:e.response?.data?.error||e.message}))`);
 assert.equal((await call(win,'get','/customers')).status,401);
 assert.equal((await call(win,'post','/access/login',{email:'owner@test.example',password:'Firebase-Test-12345'})).status,200);
 const customer=await call(win,'post','/customers',{name:'Firebase test customer',mobile:'9000000001',address:'Demo Town'});assert.equal(customer.status,201,JSON.stringify(customer));
 const product=await call(win,'post','/products',{name:'Last stock test',stock:3,price:100,sku:'PN-100',model_number:'MODEL-123',serial_number:'SN-789',warranty_months:12});assert.equal(product.status,201,JSON.stringify(product));
 const cashier=await call(win,'post','/access/staff',{name:'Cashier test',email:'cashier@test.example',password:'Cashier-Test-12345',role:'cashier'});assert.equal(cashier.status,201,JSON.stringify(cashier));
 assert.equal((await call(win,'get','/access/me')).data.role,'owner','Adding staff signed out the owner');
 const second=await windowFor('cashier-'+path.basename(temp));const staffLogin=await call(second,'post','/access/login',{email:'cashier@test.example',password:'Cashier-Test-12345'});assert.equal(staffLogin.status,200,JSON.stringify(staffLogin));
 assert.equal((await call(second,'post','/products',{name:'Forbidden',stock:99})).status,403);
 const body={lines:[{product_id:product.data.id,description:'Last stock test',quantity:2,rate:100}],sale_type:'cash'};
 const sales=await Promise.all([call(win,'post','/invoices',body),call(second,'post','/invoices',body)]);assert.deepEqual(sales.map(r=>r.status).sort(),[201,400],JSON.stringify(sales));
 const successful=sales.find(r=>r.status===201);assert.equal(successful.data.lines[0].product_number,'PN-100');assert.equal(successful.data.lines[0].model_number,'MODEL-123');assert.equal(successful.data.lines[0].warranty_months,12);const metadataPrint=await call(win,'get','/invoices/'+successful.data.id+'/print?paper=A5&language=en');for(const text of ['Model no.: MODEL-123','Serial no.: SN-789','Warranty: 12 months'])assert.ok(metadataPrint.data.includes(text),text+' missing');
 const saved=await db.collection('_spark_shop').doc('main').collection('products').doc(product.data.id).get();assert.equal(saved.data().stock,1);
 await db.collection('_spark_shop').doc('main').collection('estimates').doc('legacy-metadata-test').set({id:'legacy-metadata-test',number:'LEGACY-001',title:'Quotation',subtotal:200,total:200,discount:0,lines:[1,2].map(i=>({description:'Legacy item '+i,product_id:product.data.id,quantity:1,rate:100,line_total:100}))});
 const legacyPrint=await call(second,'get','/estimates/legacy-metadata-test/print?paper=A5&language=en');assert.ok(!legacyPrint.data.includes('Product no.:'),'Item code printed on invoice');assert.equal((legacyPrint.data.match(/Model no\.: MODEL-123/g)||[]).length,2);
 assert.equal((await call(win,'put','/products/'+product.data.id,{model_number:'CHANGED-MODEL'})).status,200);const preserved=await call(win,'get','/invoices/'+successful.data.id+'/print?paper=A5&language=en');assert.ok(preserved.data.includes('Model no.: MODEL-123'));assert.ok(!preserved.data.includes('CHANGED-MODEL'),'Changing catalogue modified saved bill model');
 const key=require('crypto').randomUUID(), service={lines:[{description:'Service',details:'Warranty: 12 months\nKeep receipt <original>',quantity:1,rate:50}],sale_type:'cash'};
 const one=await call(second,'post','/invoices',service,key), two=await call(second,'post','/invoices',service,key);assert.equal(one.status,201,JSON.stringify(one));assert.equal(two.data.id,one.data.id);
 assert.equal((await call(second,'post','/invoices',{...service,discount:1},key)).status,409);
 assert.equal(one.data.lines[0].details,service.lines[0].details);
 const edited=await call(second,'put','/invoices/'+one.data.id,{...one.data,lines:[{...one.data.lines[0],details:'Warranty: 24 months\nSerial: TV-123'}]});assert.equal(edited.status,200,JSON.stringify(edited));assert.equal(edited.data.lines[0].details,'Warranty: 24 months\nSerial: TV-123');
 const detailPrint=await call(win,'get','/invoices/'+one.data.id+'/print?paper=A5&language=en');assert.ok(detailPrint.data.includes('Warranty: 24 months'));assert.ok(detailPrint.data.includes('Serial: TV-123'));
 for(const label of ['Product no.:','Model no.:','Serial no.:'])assert.ok(!detailPrint.data.includes(label),'Empty optional field printed: '+label);
 await win.reload();await js(win,"import('/src/services/api.ts').then(m=>{window.testAPI=m.default;})");for(let i=0;i<100;i++){if(await js(win,"Boolean(document.querySelector('.shop-page'))"))break;await new Promise(r=>setTimeout(r,100));}
 await js(win,"(()=>{const page=document.querySelector('.shop-page');if(!page)throw Error('Dashboard missing');const marker=document.createElement('i');marker.id='refresh-marker';page.appendChild(marker);const dialog=document.createElement('div');dialog.id='draft-test';dialog.setAttribute('role','dialog');const input=document.createElement('input');input.value='Unsaved warranty note';dialog.appendChild(input);document.body.appendChild(dialog)})()");
 await call(win,'post','/invoices',{lines:[{description:'Refresh test',quantity:1,rate:1}],sale_type:'cash'});
 await new Promise(r=>setTimeout(r,6000));assert.equal(await js(win,"Boolean(document.getElementById('refresh-marker'))&&document.querySelector('#draft-test input').value==='Unsaved warranty note'"),true,'Refresh lost an open draft');
 await js(win,"document.getElementById('draft-test').remove()");for(let i=0;i<50;i++){if(!await js(win,"Boolean(document.getElementById('refresh-marker'))"))break;await new Promise(r=>setTimeout(r,100));}assert.equal(await js(win,"Boolean(document.getElementById('refresh-marker'))"),false,'Pending changes did not refresh automatically after closing draft');

 const oneCustomer=await call(win,'post','/customers',{name:'One-time customer',mobile:'9000000999',address:'Demo Town'});assert.equal(oneCustomer.status,201);
 const capture=async()=>({metadata:(await db.doc('_spark_shop/main').get()).data(),collections:Object.fromEntries(await Promise.all(names.map(async name=>[name,(await db.collection('_spark_shop').doc('main').collection(name).get()).docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>a.id.localeCompare(b.id))]))),requests:(await db.collection('_spark_requests').get()).size,audit:(await db.collection('_spark_audit').get()).size});
 const beforeOne=await capture();
 for(const paper of ['A4','A5']){const once=await call(second,'post','/invoices/one-time-print?paper='+paper+'&language=en',{number:'ONE-TEST',customer_id:oneCustomer.data.id,lines:[{product_id:product.data.id,description:'One time product',quantity:999,rate:100}]});assert.equal(once.status,200,JSON.stringify(once));assert.ok(once.data.includes('One-time customer'));assert.ok(once.data.includes('Warranty: 12 months'));assert.ok(once.data.includes('Model no.: CHANGED-MODEL'));assert.ok(!once.data.includes('Product no.:'));}
 assert.deepEqual(await capture(),beforeOne,'Print-only invoice changed records, stock, payments or counters');
 assert.equal((await call(second,'post','/invoices/one-time-print',{...service,number:'ONE-INVALID'})).status,400);
 await js(win,"[...document.querySelectorAll('.shop-sidebar button')].find(b=>b.textContent.trim()==='Sales & invoices').click()");
 for(let i=0;i<100;i++){if(await js(win,"document.querySelector('.shop-page h1')?.textContent==='Sales & invoices'"))break;await new Promise(r=>setTimeout(r,100));}
 for(let i=0;i<100;i++){if(await js(win,"Boolean([...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='New invoice'))"))break;await new Promise(r=>setTimeout(r,100));}
 await js(win,"[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='New invoice').click()");
 for(let i=0;i<100;i++){if(await js(win,"Boolean(document.querySelector('[aria-label=\"Find a product\"]'))"))break;await new Promise(r=>setTimeout(r,100));}
 console.log('Focusing product search:',await js(win,"[...document.querySelectorAll('.shop-editor-page h1')].map(h=>h.textContent).join(' | ')"));await js(win,"document.querySelector('[aria-label=\"Find a product\"]').focus()");await win.webContents.insertText('Last stock test');await new Promise(r=>setTimeout(r,300));await js(win,"document.querySelector('.shop-product-results button').click()");
 assert.equal(await js(win,"document.querySelector('[aria-label=\"Item 1 warranty months\"]').value"),'12','Catalogue warranty did not reach the invoice editor');
 assert.equal(await js(win,"document.querySelector('.invoice-item-extra').open"),false,'Extra details are expanded by default');
 assert.equal(await js(win,"document.querySelectorAll('.invoice-item-card').length"),1);
 await js(win,"[...document.querySelectorAll('.shop-editor-page button')].find(b=>b.textContent.trim()==='Cancel').click()");
 const beforeUIPrint=await capture();
 await js(win,"[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='One Time Invoice').click()");
 for(let i=0;i<100;i++){if(await js(win,"Boolean(document.querySelector('[aria-label=\"Find a product\"]'))"))break;await new Promise(r=>setTimeout(r,100));}
 assert.equal(await js(win,"Boolean(document.querySelector('[aria-label=\"Find a product\"]'))"),true,'Regular invoice editor did not open');
 assert.equal(await js(win,"Boolean(document.querySelector('[aria-label=\"Find a product\"]'))"),true,'One Time Invoice editor did not open');
 await js(win,"document.querySelector('.shop-editor-page [aria-label=\"Customer\"]').focus()");await win.webContents.insertText('One-time customer');
 for(let i=0;i<50;i++){if(await js(win,"[...document.querySelectorAll('[role=option]')].some(o=>o.textContent.includes('One-time customer'))"))break;await new Promise(r=>setTimeout(r,100));}
 await js(win,"[...document.querySelectorAll('[role=option]')].find(o=>o.textContent.includes('One-time customer')).click()");
 console.log('Focusing product search:',await js(win,"[...document.querySelectorAll('.shop-editor-page h1')].map(h=>h.textContent).join(' | ')"));await js(win,"document.querySelector('[aria-label=\"Find a product\"]').focus()");await win.webContents.insertText('Last stock test');await new Promise(r=>setTimeout(r,300));await js(win,"document.querySelector('.shop-product-results button').click()");
 fs.writeFileSync(path.join(temp,'compact-item-editor.png'),(await win.capturePage()).toPNG());
 await js(win,"[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Preview / print only').click()");
 let previewReady=false;for(let i=0;i<150;i++){previewReady=await js(win,"Boolean(document.querySelector('.shop-preview')?.contentWindow?.printReady)");if(previewReady)break;await new Promise(r=>setTimeout(r,100));}assert.ok(previewReady,'One Time Invoice preview did not open');
 assert.equal(await js(win,"document.querySelector('.shop-preview').contentDocument.body.innerText.includes('Warranty: 12 months')"),true);
 assert.deepEqual(await capture(),beforeUIPrint,'One Time Invoice UI saved a sale or modified stock');
 await js(win,"[...document.querySelectorAll('[role=dialog]')].at(-1).querySelector('[aria-label=\"Close dialog\"]').click()");
 await js(win,"[...document.querySelectorAll('.shop-editor-page button')].find(b=>b.textContent.trim()==='Cancel').click()");
 console.log('PASS: compact item editor transfers 12-month catalogue warranty; One Time Invoice UI prints with only customer data saved and no sales/payment/stock/counter/audit changes.');
 const escaped=await js(second,`(async()=>{const b=(await import('/src/firebase/client.ts')).emulatorBindings;try{await b.runTransaction(b.db,async t=>{const ref=b.doc(b.db,'_spark_shop','main');const m=await t.get(ref);t.update(ref,{revision:m.data().revision+1,updated_at:new Date().toISOString(),sequences:m.data().sequences});t.update(b.doc(b.db,'_spark_shop','main','products',${JSON.stringify(product.data.id)}),{price:999});});return 'allowed';}catch(e){return e.code;}})()`);assert.equal(escaped,'permission-denied');
 const snapshot=await call(win,'post','/sync/snapshot');assert.equal(snapshot.status,201,JSON.stringify(snapshot));const preview=await call(win,'get','/sync/history/'+snapshot.data.id+'/preview');assert.equal(preview.status,200);assert.ok(preview.data.collections.every(c=>c.added===0&&c.removed===0));
 const estimate=Object.values(fixture.estimates).find(e=>e.number==='EST-0001');const printed=await call(win,'get','/estimates/'+estimate.id+'/print?paper=A5&language=gu');assert.equal(printed.status,200);assert.ok(printed.data.includes('Payment QR'));
 await js(win,`(()=>{const iframe=document.createElement('iframe');iframe.id='print-test';iframe.srcdoc=${JSON.stringify(printed.data)};document.body.appendChild(iframe);})()`);
 for(let i=0;i<100;i++){if(await js(win,"Boolean(document.getElementById('print-test')?.contentWindow?.printReady)"))break;await new Promise(r=>setTimeout(r,100));}
 const pages=await js(win,"[...document.getElementById('print-test').contentDocument.querySelectorAll('.page')].map(p=>p.querySelectorAll('tbody tr').length)");assert.equal(pages.reduce((a,b)=>a+b,0),13);assert.ok(pages.every(n=>n>0));
 const pdffile=path.join(temp,'firebase-a5.pdf');fs.writeFileSync(pdffile,await win.webContents.printToPDF({pageSize:'A5'}));
 await second.reload();await js(second,"import('/src/services/api.ts').then(m=>{window.testAPI=m.default;})");assert.equal((await call(second,'get','/access/me')).data.role,'cashier');
 assert.equal((await call(win,'put','/access/staff/'+cashier.data.id,{active:false})).status,200);
 for(let i=0;i<30;i++){if((await call(second,'get','/access/me')).status===401)break;await new Promise(r=>setTimeout(r,100));}
 assert.equal((await call(second,'get','/customers')).status,401);
 console.log('PASS: Firebase owner/staff login, owner retained after adding staff, database rules, simultaneous stock sales, duplicate retries, cloud snapshot/preview, A5 Gujarati print with 13 items, saved login, and staff revocation. Tests used local emulators only.');
}
app.whenReady().then(run).catch(async e=>{console.error(e);fs.writeFileSync(path.join(__dirname,'../.test-data/ui-failure.txt'),await windows[0].webContents.executeJavaScript('document.body.innerText'));process.exitCode=1;}).finally(()=>{windows.forEach(w=>w.destroy());app.exit(process.exitCode||0);});
