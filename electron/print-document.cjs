const { BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function printOptions(paper) {
  if (!['A4', 'A5'].includes(paper)) throw new Error('Select A4 or A5 paper.');
  return { silent: false, pageSize: paper, landscape: false, scaleFactor: 100,
    printBackground: true, pagesPerSheet: 1, copies: 1, header: '', footer: '',
    margins: { marginType: 'custom', top: 23, bottom: 23, left: 23, right: 23 } };
}

async function prepareDocument(request, parent) {
  printOptions(request?.paper);
  if (typeof request.html !== 'string' || request.html.length > 8 * 1024 * 1024 ||
      !Number.isInteger(request.pages) || request.pages < 1 || request.pages > 500) {
    throw new Error('Open a completed document preview before printing.');
  }
  const window = new BrowserWindow({ show: false, parent,
    title: 'ShopSuite ' + String(request.title || '').slice(0, 120),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true,
      partition: 'shopsuite-print-' + require('crypto').randomUUID() } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  // Match the preview's paper and margins while preserving its measured rows.
  const protection = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">`;
  const html = request.html.replace(/<head\b[^>]*>/i, match => match + protection)
    .replace(/<\/head>/i, `<style>@page{size:${request.paper} portrait;margin:6mm}</style></head>`);
  let folder;
  const cleanup = () => {
    if (folder) {
      fs.rmSync(folder, { recursive: true, force: true });
      folder = undefined;
    }
  };
  window.once('closed', cleanup);
  try {
    // Keep the document out of the navigation URL. Encoded Gujarati text and
    // embedded images can exceed Chromium's URL limit even for valid previews.
    folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'shopsuite-print-'));
    const file = path.join(folder, 'document.html');
    await fs.promises.writeFile(file, html, { encoding: 'utf8', mode: 0o600 });
    await window.loadFile(file);
    await window.webContents.executeJavaScript(`(async()=>{
      await document.fonts.ready;
      await Promise.all([...document.images].map(img=>img.decode().catch(()=>{})));
    })()`);
    const pages = await window.webContents.executeJavaScript("document.querySelectorAll('.page').length");
    if (pages !== request.pages) throw new Error('Print layout changed. Reopen the preview and try again.');
    return window;
  } catch (error) {
    if (!window.isDestroyed()) window.destroy();
    cleanup();
    throw error;
  }
}

async function createPDF(output) {
  return output.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
}

module.exports = { prepareDocument, printOptions, createPDF };
