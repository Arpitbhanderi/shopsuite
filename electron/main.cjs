const path = require('path');
const { pathToFileURL } = require('url');

// Some environments (e.g. terminals inside VSCode) set ELECTRON_RUN_AS_NODE,
// which turns Electron into plain Node and breaks the app. Relaunch clean.
if (process.env.ELECTRON_RUN_AS_NODE) {
  delete process.env.ELECTRON_RUN_AS_NODE;
  const { spawn } = require('child_process');
  spawn(process.execPath, [path.join(__dirname, '..')], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  }).unref();
  process.exit(0);
}

// If the launching console goes away, logging must not crash the app
process.stdout?.on?.('error', () => {});
process.stderr?.on?.('error', () => {});

const { app, BrowserWindow, shell, dialog, ipcMain } = require('electron');
if (process.env.EMI_DATA_DIR) app.setPath('userData', path.join(process.env.EMI_DATA_DIR, 'desktop-profile'));
let trustedFingerprint = '';
let shopUrl = '';
ipcMain.handle('print-document', async (event, request) => {
  if (!shopUrl || event.senderFrame !== event.sender.mainFrame ||
      new URL(event.senderFrame.url).origin !== new URL(shopUrl).origin) throw new Error('Invalid application origin');
  const printing = require('./print-document.cjs');
  const output = await printing.prepareDocument(request, BrowserWindow.fromWebContents(event.sender));
  try {
    return await new Promise((resolve, reject) => output.webContents.print(printing.printOptions(request.paper), (success, reason) => {
      if (success) resolve({ ok: true });
      else if (/cancel/i.test(reason || '')) resolve({ ok: false, cancelled: true });
      else reject(new Error(reason || 'Windows could not print this document.'));
    }));
  } finally { if (!output.isDestroyed()) output.destroy(); }
});
// A daily copy of the shop records in Documents\ShopSuite Backups, so a copy
// exists outside Firebase and outside AppData. The newest 30 days are kept.
ipcMain.handle('save-daily-backup', async (event, json) => {
  if (!shopUrl || event.senderFrame !== event.sender.mainFrame ||
      new URL(event.senderFrame.url).origin !== new URL(shopUrl).origin) throw new Error('Invalid application origin');
  if (typeof json !== 'string' || json.length < 2 || json.length > 300 * 1024 * 1024) throw new Error('Invalid backup');
  JSON.parse(json); // only well-formed records are written
  const fs = require('node:fs/promises');
  const folder = path.join(app.getPath('documents'), 'ShopSuite Backups');
  await fs.mkdir(folder, { recursive: true });
  const day = new Date().toLocaleDateString('en-CA');
  const file = path.join(folder, `shopsuite-backup-${day}.json`);
  await fs.writeFile(file + '.tmp', json, 'utf8'); await fs.rename(file + '.tmp', file);
  const old = (await fs.readdir(folder)).filter(name => /^shopsuite-backup-\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort().slice(0, -30);
  for (const name of old) await fs.unlink(path.join(folder, name)).catch(() => {});
  return { ok: true, file };
});
// Only this computer's generated certificate is accepted for the local hub.
ipcMain.handle('save-document-pdf', async (event, request) => {
  if (!shopUrl || event.senderFrame !== event.sender.mainFrame ||
      new URL(event.senderFrame.url).origin !== new URL(shopUrl).origin) throw new Error('Invalid application origin');
  const parent = BrowserWindow.fromWebContents(event.sender);
  const printing = require('./print-document.cjs');
  const output = await printing.prepareDocument(request, parent);
  try {
    const title = String(request.title || 'Invoice').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120);
    const destination = await dialog.showSaveDialog(parent, {
      title: 'Save invoice as PDF', defaultPath: title + '.pdf',
      filters: [{ name: 'PDF document', extensions: ['pdf'] }],
    });
    if (destination.canceled || !destination.filePath) return { ok: false, cancelled: true };
    const pdf = await printing.createPDF(output);
    await require('node:fs/promises').writeFile(destination.filePath, pdf);
    return { ok: true };
  } finally { if (!output.isDestroyed()) output.destroy(); }
});

app.on('certificate-error', (event, _contents, url, _error, certificate, callback) => {
  try {
    const fingerprint = new (require('crypto').X509Certificate)(certificate.data).fingerprint256.replace(/:/g, '').toLowerCase();
    if (shopUrl && new URL(url).origin === shopUrl && fingerprint === trustedFingerprint) { event.preventDefault(); return callback(true); }
  } catch { /* invalid certificates remain rejected */ }
  callback(false);
});
ipcMain.handle('enable-phone-access', async event => {
  if (!shopUrl || new URL(event.senderFrame.url).origin !== shopUrl) throw new Error('Invalid application origin');
  const cookies = await event.sender.session.cookies.get({ url: shopUrl, name: 'zv_session' });
  const role = await new Promise((resolve,reject) => {
    const https = require('https');
    const dir = process.env.EMI_DATA_DIR || path.join(process.env.APPDATA || require('os').homedir(), 'EMI Manager');
    const request = https.get(shopUrl + '/api/access/me', { ca: require('fs').readFileSync(path.join(dir, 'network', 'server-cert.pem')), checkServerIdentity: () => undefined, headers: { Cookie: cookies.map(cookie=>cookie.name+'='+cookie.value).join('; ') } }, res => { let body='';res.on('data',chunk=>body+=chunk);res.on('end',()=>{try{resolve(JSON.parse(body).role);}catch{resolve(null);}}); });
    request.on('error', reject);
  }).catch(() => null);
  // The renderer cannot provide shell commands. Confirm the signed-in owner
  // through the same window before invoking this fixed, narrow firewall rule.
  if (role !== 'owner') throw new Error('Only the owner can enable phone access');
  const rule = "if (!(Get-NetFirewallRule -DisplayName 'ShopSuite Shop Phones' -ErrorAction SilentlyContinue)) { New-NetFirewallRule -DisplayName 'ShopSuite Shop Phones' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8787 -Profile Private -RemoteAddress LocalSubnet | Out-Null }";
  const encoded = Buffer.from(rule, 'utf16le').toString('base64');
  const script = `Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -ArgumentList '-NoProfile','-EncodedCommand','${encoded}'`;
  await new Promise((resolve,reject) => { require('child_process').execFile('powershell.exe', ['-NoProfile','-Command',script], { windowsHide: true }, error => error ? reject(error) : resolve()); });
  return { ok: true };
});

// Errors also go to %APPDATA%\EMI Manager\error.log so they are diagnosable
function logError(context, error) {
  try {
    const fs = require('fs');
    const dir = path.join(process.env.APPDATA || require('os').homedir(), 'EMI Manager');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, 'error.log'),
      `[${new Date().toISOString()}] ${context}: ${String((error && error.stack) || error)}\n`
    );
  } catch { /* logging must never crash the app */ }
}

process.on('uncaughtException', (error) => {
  logError('uncaughtException', error);
  dialog.showErrorBox('ShopSuite error', String((error && error.stack) || error));
});

// Single instance — clicking the launcher twice focuses the existing window
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;

  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.setFullScreen(true);
      win.focus();
    }
  });

  // Backend is ESM, so it is loaded via dynamic import from this CJS entry
  function backend(rel) {
    return import(pathToFileURL(path.join(__dirname, '../backend/dist', rel)).href);
  }

  async function startServer() {
    const dataFolder = process.env.EMI_DATA_DIR || path.join(process.env.APPDATA || require('os').homedir(), 'EMI Manager');
    const hosted = require('./hosted-config.cjs').hostedUrl(dataFolder) || (!process.env.EMI_DATA_DIR ? require('./firebase-default.json').url : null);
    if (hosted) {
      shopUrl = hosted;
      // A hosted client starts no local writer or Firebase mirror. Use normal TLS.
      trustedFingerprint = '';
      return hosted;
    }
    process.env.AUTH_REQUIRED = '1';
    process.env.HUB_MODE = '1';
    // Packaged apps keep private Firebase credentials beside the user's data,
    // outside the distributable executable.
    if (app.isPackaged && !process.env.FIREBASE_CONFIG_PATH) {
      process.env.FIREBASE_CONFIG_PATH = path.join(
        process.env.APPDATA || require('os').homedir(),
        'EMI Manager', 'firebaseServiceAccountKey.json'
      );
    }
    const { initializeDb } = await backend('db/localdb.js');
    initializeDb();
    const { initCloudBackup, restoreFromCloudIfEmpty } = await backend('db/cloudBackup.js');
    initCloudBackup();
    await restoreFromCloudIfEmpty();
    const { importItemsCsv } = await backend('routes/documents.js');
    await importItemsCsv().catch((error) => logError('catalogue import', error));
    const { default: expressApp } = await backend('app.js');
    const { startHub } = await backend('security/hub.js');
    const hub = await startHub(expressApp);
    trustedFingerprint = hub.fingerprint; shopUrl = hub.url;
    return hub.url;
  }

  async function createWindow() {
    win = new BrowserWindow({
      width: 1280,
      height: 800,
      fullscreen: true,
      show: false,
      title: 'ShopSuite',
      icon: path.join(__dirname, 'assets/shopsuite.png'),
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        preload: path.join(__dirname, 'preload.cjs'),
        nodeIntegration: false,
      },
    });

    win.once('ready-to-show', () => win.show());
    win.webContents.on('before-input-event', (event,input) => {
      if(input.type==='keyDown' && input.key==='F11'){
        event.preventDefault();win.setFullScreen(!win.isFullScreen());
      }
    });

    // Keep renderer failures visible in the application error log. This is
    // especially useful on shop PCs where Developer Tools are not open.
    win.webContents.on('console-message', (event) => {
      if (event.level === 'warning' || event.level === 'error') logError('renderer console', `${event.sourceId}:${event.lineNumber} ${event.message}`);
    });
    win.webContents.on('did-fail-load', (_event, code, description, url) => {
      logError('renderer load', `${code} ${description}: ${url}`);
    });
    win.webContents.on('render-process-gone', (_event, details) => {
      logError('renderer process', `${details.reason} (exit code ${details.exitCode})`);
    });

    // External links open in the default browser, not inside the app
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('blob:')) return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: { nodeIntegration: false, contextIsolation: true } } };
      if (url.startsWith('shopsuite:')) return { action: 'deny' };
      // Only web, mail, phone and WhatsApp links leave the app; file:, ms-* and
      // other protocol handlers could launch local programs.
      try { if (['https:', 'http:', 'mailto:', 'tel:', 'whatsapp:'].includes(new URL(url).protocol)) shell.openExternal(url); } catch { /* invalid URL */ }
      return { action: 'deny' };
    });

    try {
      const url = await startServer();
      console.log(`ShopSuite running at ${url}`);
      await win.webContents.session.clearCache();
      await win.loadURL(url, { extraHeaders: 'Cache-Control: no-cache\n' });
    } catch (error) {
      logError('startup', error);
      dialog.showErrorBox('ShopSuite failed to start', String((error && error.stack) || error));
      app.quit();
    }
  }

  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
