// Desktop check: after a save, the page reloads its records in place. The search
// text, filtered list and the page itself are kept (no rebuild), and the saved
// change appears. Uses a temporary database only.
// Run: node_modules\electron\dist\electron.exe tools/verify-live-refresh.cjs
// (in a VS Code terminal, clear ELECTRON_RUN_AS_NODE first).
const { app, BrowserWindow } = require('electron');
const { mkdtempSync } = require('fs');
const { pathToFileURL } = require('url');
const path = require('path');
const os = require('os');
const root = path.resolve(__dirname, '..');
process.env.EMI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'shopsuite-refresh-'));
setTimeout(() => { console.error('FAIL: timed out'); app.exit(1); }, 90000);
app.whenReady().then(async () => {
  let server;
  try {
    const { default: expressApp } = await import(pathToFileURL(path.join(root, 'backend/dist/app.js')).href);
    server = expressApp.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const api = async (url, body, method = body ? 'POST' : 'GET') => (await fetch(base + '/api' + url, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json();
    const target = await api('/products', { name: '6A Modular Switch', price: 50, stock: 10, gst_rate: 0 });
    await api('/products', { name: '16A Modular Switch', price: 90, stock: 10, gst_rate: 0 });
    await api('/products', { name: '2 Pin Top', price: 20, stock: 10, gst_rate: 0 });

    const win = new BrowserWindow({ show: false, width: 1440, height: 1000, webPreferences: { contextIsolation: true, backgroundThrottling: false, offscreen: true } });
    const js = (code) => win.webContents.executeJavaScript(code);
    const wait = async (code, what, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(code)) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error('Timed out waiting for: ' + what); };
    const tableText = "(document.querySelector('.shop-table tbody')?.innerText || '')";
    await win.loadURL(base);
    await wait("[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Products & stock')", 'navigation');
    await js("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Products & stock').click()");
    await wait(`${tableText}.includes('2 Pin Top')`, 'stock list');

    // Search with words in a different spelling and a typo.
    await js(`(() => { const el = document.querySelector('[aria-label="Search records"]'); el.__keep = true;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '6a swtich');
      el.dispatchEvent(new Event('input', { bubbles: true })); el.blur(); })()`);
    await wait(`${tableText}.includes('6A Modular Switch') && !${tableText}.includes('2 Pin Top') && !${tableText}.includes('16A Modular Switch')`, 'search "6a swtich" to show only 6A Modular Switch');
    console.log('PASS: "6a swtich" finds 6A Modular Switch only');

    // A save changes the price; the app notices within ~5 s and reloads in place.
    await api(`/products/${target.id}`, { price: 77 }, 'PUT');
    await wait(`${tableText}.includes('77.00')`, 'new price after automatic refresh', 20000);
    const state = await js(`(() => { const el = document.querySelector('[aria-label="Search records"]'); return { value: el.value, kept: el.__keep === true, text: ${tableText} }; })()`);
    if (state.value !== '6a swtich') throw new Error('Search text was reset to "' + state.value + '"');
    if (!state.kept) throw new Error('The page was rebuilt (search box replaced)');
    if (state.text.includes('2 Pin Top')) throw new Error('Filter was lost after refresh');
    console.log('PASS: after the save the new price shows, the search text and filter are kept, and the page was not rebuilt');
    server.close(); app.exit(0);
  } catch (error) {
    console.error('FAIL:', error.message);
    server?.close(); app.exit(1);
  }
});
