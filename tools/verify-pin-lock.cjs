// Desktop check: app PIN lock and the "still signed in, reconnecting" screen.
// Uses a temporary database only.
// Run: node_modules\electron\dist\electron.exe tools/verify-pin-lock.cjs
// (in a VS Code terminal, clear ELECTRON_RUN_AS_NODE first).
const { app, BrowserWindow, session } = require('electron');
const { mkdtempSync } = require('fs');
const { pathToFileURL } = require('url');
const path = require('path');
const os = require('os');
const root = path.resolve(__dirname, '..');
process.env.EMI_DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'shopsuite-pin-'));
setTimeout(() => { console.error('FAIL: timed out'); app.exit(1); }, 120000);
app.whenReady().then(async () => {
  let server;
  try {
    const { default: expressApp } = await import(pathToFileURL(path.join(root, 'backend/dist/app.js')).href);
    server = expressApp.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const ses = session.defaultSession;
    await ses.clearStorageData();
    let blockMe = false;
    ses.webRequest.onBeforeRequest((details, done) => done({ cancel: blockMe && details.url.includes('/api/access/me') }));
    let win;
    app.on('window-all-closed', () => {});
    const open = async () => { const old = win; win = new BrowserWindow({ show: false, width: 420, height: 860, webPreferences: { contextIsolation: true, backgroundThrottling: false, offscreen: true } }); old?.destroy(); await win.loadURL(base); };
    const js = (code) => win.webContents.executeJavaScript(code);
    const wait = async (code, what, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(code)) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error('Timed out waiting for: ' + what); };
    const text = "document.body.innerText";
    const appVisible = "(() => { const h = document.querySelector('.shop-app'); return !!h && getComputedStyle(h).visibility === 'visible'; })()";
    const typePin = (pin) => js(`(() => { const el = document.querySelector('.pin-input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '${pin}');
      el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const pass = (m) => console.log('PASS: ' + m);

    await open();
    await wait(appVisible, 'app opens');

    // Save PIN 1234 for this device exactly as Settings does (PBKDF2), asked after 30 s away.
    await js(`(async () => {
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const base = await crypto.subtle.importKey('raw', new TextEncoder().encode('1234'), 'PBKDF2', false, ['deriveBits']);
      const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 120000 }, base, 256);
      const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('shopsuite-pin:local', JSON.stringify({ salt: hex(salt), hash: hex(bits), length: 4, delay: 30, iterations: 120000 }));
    })()`);
    await open(); // a fresh window = the phone reopening the app
    await wait(`${text}.includes('Enter your PIN')`, 'PIN screen on reopen');
    if (await js(appVisible)) throw new Error('shop is visible behind the PIN screen');
    pass('reopening the app asks for the PIN and hides the shop');
    if (process.env.PIN_SHOT) require('fs').writeFileSync(process.env.PIN_SHOT, (await win.webContents.capturePage()).toPNG());

    await typePin('9999');
    await wait(`${text}.includes('Wrong PIN')`, 'wrong PIN message');
    if (await js(appVisible)) throw new Error('wrong PIN opened the app');
    pass('wrong PIN is refused');

    await typePin('1234');
    await wait(appVisible, 'unlock with right PIN');
    pass('right PIN opens the shop');

    await win.reload();
    await wait(appVisible, 'app after reload');
    await new Promise((r) => setTimeout(r, 800));
    if (await js(`${text}.includes('Enter your PIN')`)) throw new Error('a quick reload (auto update) asked for the PIN');
    pass('an automatic page reload while in use does not ask again');

    // Leave the app for 31 s (clock moved forward) and come back.
    const away = (ms) => js(`(() => {
      const real = Date.now.bind(Date);
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      Date.now = () => real() + ${ms};
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
    })()`);
    await away(10000);
    await new Promise((r) => setTimeout(r, 500));
    if (await js(`${text}.includes('Enter your PIN')`)) throw new Error('locked after only 10 s away');
    pass('10 s away does not lock (setting is 30 s)');
    await win.reload();
    await wait(appVisible, 'app after reload');
    await away(31000);
    await wait(`${text}.includes('Enter your PIN')`, 'lock after 31 s away');
    pass('31 s away locks the app');
    await typePin('1234');
    await wait(appVisible, 'unlock again');

    // No connection at startup: stays signed in and reconnects by itself.
    await js("localStorage.removeItem('shopsuite-pin:local')");
    blockMe = true;
    await open();
    await wait(`${text}.includes('Reconnecting')`, 'reconnecting screen');
    if (await js(`${text}.includes('Sign in') && !!document.querySelector('input[type=password]')`)) throw new Error('password form shown while offline');
    pass('no connection at startup shows "Reconnecting", not the password form');
    blockMe = false;
    await wait(appVisible, 'auto reconnect', 12000);
    pass('the shop opens by itself when the connection is back');
    app.exit(0);
  } catch (error) {
    console.error('FAIL:', error.message);
    app.exit(1);
  } finally {
    server?.close();
  }
});
