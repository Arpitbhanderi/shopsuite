const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
app.disableHardwareAcceleration();
process.env.EMI_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'shopsuite-item-units-'));
process.env.AUTH_REQUIRED = '0';
app.setPath('userData', path.join(process.env.EMI_DATA_DIR, 'profile'));
let server, win;
app.whenReady().then(async () => {
  try {
    const api = (await import('../backend/dist/app.js')).default;
    server = api.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = async (route, body, method = body ? 'POST' : 'GET') => {
      const response = await fetch(base + '/api' + route, { method, headers: {'Content-Type':'application/json'}, ...(body ? {body:JSON.stringify(body)} : {}) });
      const data = await response.json();
      assert.ok(response.ok, JSON.stringify(data)); return data;
    };
    const product = await request('/products', {name:'Wire clip', unit:'Box', price:60, stock:100});
    win = new BrowserWindow({show:false, width:1360, height:1000, webPreferences:{backgroundThrottling:false, offscreen:true}});
    const js = code => win.webContents.executeJavaScript(code, true);
    const wait = async code => { const end = Date.now()+15000; while(Date.now()<end) {if(await js(code))return; await new Promise(resolve=>setTimeout(resolve,50));} throw Error('Timeout: '+code); };
    const click = text => js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b)throw Error('Missing button');b.click();})()`);
    const input = (label,value) => js(`(()=>{const e=document.querySelector('input[aria-label="${label}"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(String(value))});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const selectUnit = value => js(`(()=>{const e=document.querySelector('select[aria-label="Item 1 unit"]');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await win.loadURL(base); await wait("document.querySelector('.shop-sidebar')");
    await click('Sales & invoices'); await wait("[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='New invoice')");
    await click('New invoice'); await wait("document.querySelector('[aria-label=\"Find a product\"]')");
    await input('Find a product','Wire'); await wait("document.querySelector('.shop-product-results button')");
    await js("document.querySelector('.shop-product-results button').click();void 0;");
    await wait("document.querySelector('[aria-label=\"Item 1 unit\"]').value===''");
    await selectUnit('Box');
    await input('Item 1 quantity',15); await wait("document.querySelector('[aria-label=\"Item 1 total\"]').textContent.includes('900.00')");
    await selectUnit('Nos');
    // Adding the same catalogue product with a different unit must create a separate line.
    await input('Find a product','Wire'); await wait("document.querySelector('.shop-product-results button')");
    await js("document.querySelector('.shop-product-results button').click();void 0;");
    await wait("document.querySelectorAll('.invoice-item-card').length===2");
    await selectUnit('Box'); await input('Item 1 discount',30);
    await wait("document.querySelector('[aria-label=\"Item 1 total\"]').textContent.includes('870.00')");
    win.setSize(390,844);
    await new Promise(resolve=>setTimeout(resolve,300));
    await wait("document.querySelector('.shop-page').scrollWidth<=document.querySelector('.shop-page').clientWidth+1");
    const out = path.join(__dirname,'../.test-data/item-units');fs.mkdirSync(out,{recursive:true});
    await js("document.querySelector('.invoice-item-card').scrollIntoView({block:'center'});void 0;");
    await new Promise(resolve=>setTimeout(resolve,600));
    fs.writeFileSync(path.join(out,'mobile-editor.png'),(await win.webContents.capturePage()).toPNG());
    win.setSize(1360,1000);
    await new Promise(resolve=>setTimeout(resolve,600));
    fs.writeFileSync(path.join(out,'desktop-editor.png'),(await win.webContents.capturePage()).toPNG());
    await click('Save document'); await wait("!document.querySelector('[aria-label=\"Item 1 unit\"]')");
    let invoice = (await request('/invoices'))[0];
    assert.equal(invoice.lines[0].unit,'Box');assert.equal(invoice.lines[0].line_total,870);assert.equal(invoice.total,930);
    const print = async (kind,id) => (await fetch(base+`/api/${kind}/${id}/print?language=en`)).text();
    assert.ok((await print('invoices',invoice.id)).includes('<td>15 bx</td>'));
    await click('Edit'); await wait("document.querySelector('[aria-label=\"Item 1 unit\"]').value==='Box'");
    await selectUnit('Nos');await input('Item 1 quantity',20);
    await wait("document.querySelector('[aria-label=\"Item 1 total\"]').textContent.includes('1,170.00')");
    await click('Save changes');await wait("!document.querySelector('[aria-label=\"Item 1 unit\"]')");
    invoice = (await request('/invoices'))[0];assert.equal(invoice.lines[0].unit,'Nos');
    assert.ok((await print('invoices',invoice.id)).includes('<td>20 pc</td>'));
    const line = {product_id:product.id, description:'Wire clip', quantity:3, unit:'Box', rate:60, gst_rate:18, price_includes_gst:false};
    const estimate = await request('/estimates',{lines:[line]});assert.equal(estimate.total,212.4);
    assert.ok((await print('estimates',estimate.id)).includes('<td>3 bx</td>'));
    const converted = await request(`/estimates/${estimate.id}/convert`,{});assert.equal(converted.lines[0].unit,'Box');
    const customer = await request('/customers',{name:'Test customer',mobile:'9876543210'});
    const preview = await fetch(base+'/api/invoices/one-time-print',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customer_id:customer.id,lines:[line]})});
    assert.ok(preview.ok);assert.ok((await preview.text()).includes('<td>3 bx</td>'));
    const legacy = await request('/invoices',{lines:[{product_id:product.id,description:'Wire clip',quantity:1,rate:60}]});assert.equal(legacy.lines[0].unit,'Box');
    const blank = await request('/invoices',{lines:[{product_id:product.id,description:'No unit item',quantity:50,unit:'',rate:1}]});
    assert.equal(blank.lines[0].unit,'');assert.ok((await print('invoices',blank.id)).includes('<td>50</td>'));
    const blankEstimate = await request('/estimates',{lines:[{description:'No unit estimate',quantity:30,unit:'',rate:1}]});
    assert.equal(blankEstimate.lines[0].unit,'');assert.ok((await print('estimates',blankEstimate.id)).includes('<td>30</td>'));
    const layout = await request('/estimates',{lines:[
      {description:'Wire clip',quantity:15,unit:'Set',rate:60},
      {description:'Round plate',quantity:50,unit:'Nos',rate:30},
      {description:'Connector without unit',quantity:30,unit:'',rate:40},
      {description:'Cable',quantity:6,unit:'Roll',rate:8500},
      {description:'Tape',quantity:1,unit:'Box',rate:255},
    ]});
    const printWin = new BrowserWindow({show:false,width:900,height:1000,webPreferences:{offscreen:true,backgroundThrottling:false}});
    try {
      for(const language of ['en','gu']){
        await printWin.loadURL(base+`/api/estimates/${layout.id}/print?paper=A5&language=${language}`);
        await printWin.webContents.executeJavaScript("new Promise((resolve,reject)=>{const end=Date.now()+10000;const poll=()=>{if(window.printReady)return resolve();if(Date.now()>end)return reject(Error('Print not ready'));setTimeout(poll,50);};poll();})");
        const cells=await printWin.webContents.executeJavaScript("[...document.querySelectorAll('tbody tr td:nth-child(3)')].map(cell=>{const range=document.createRange();range.selectNodeContents(cell);const rect=range.getBoundingClientRect(),bounds=cell.getBoundingClientRect();return {text:cell.textContent,nowrap:getComputedStyle(cell).whiteSpace,lines:range.getClientRects().length,fits:rect.left>=bounds.left&&rect.right<=bounds.right};})");
        assert.deepEqual(cells.map(cell=>cell.text),['15 set','50 pc','30','6 rl','1 bx']);
        assert.ok(cells.every(cell=>cell.nowrap==='nowrap'&&cell.lines===1&&cell.fits),JSON.stringify(cells));
        fs.writeFileSync(path.join(out,`short-units-${language}.png`),(await printWin.webContents.capturePage()).toPNG());
      }
    } finally {printWin.destroy();}
    console.log('PASS: product units, separate units on repeated products, live quantity/discount totals, mobile layout, save/edit/print, quotation conversion, one-time printing and catalogue fallback. Isolated test data only.');
    win.destroy();server.close();app.exit(0);
  } catch(error) {console.error(error);win?.destroy();server?.close();app.exit(1);}
});
