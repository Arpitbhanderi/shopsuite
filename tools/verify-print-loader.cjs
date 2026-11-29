const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const printing = require('../electron/print-document.cjs');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'shopsuite-print-loader-'));
app.setPath('userData', profile);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const documentHTML = (paper, padding = '') => `<!doctype html><html><head><meta charset="utf-8">
<style>@page{size:${paper};margin:6mm}.page{break-after:page} .page:last-child{break-after:auto}</style>
</head><body><!--${padding}--><div class="page">INVOICE INV-260706 ઝણકાર વિઝન</div></body></html>`;

app.whenReady().then(async () => {
  let output;
  try {
    for (const paper of ['A4', 'A5']) {
      output = await printing.prepareDocument({ paper, pages: 1, title: 'INV-260706', html: documentHTML(paper) });
      const file = fileURLToPath(output.webContents.getURL());
      assert.ok(fs.existsSync(file));
      assert.ok(await output.webContents.executeJavaScript("document.body.innerText.includes('ઝણકાર વિઝન')"));
      const pdf = await printing.createPDF(output);
      assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
      assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length, 1);
      output.destroy(); output = null;
      assert.ok(!fs.existsSync(path.dirname(file)), 'Temporary invoice was not removed');
    }
    output = await printing.prepareDocument({ paper: 'A5', pages: 1, html: documentHTML('A5', 'ગ'.repeat(300000)) });
    assert.equal(await output.webContents.executeJavaScript("document.querySelectorAll('.page').length"), 1);
    output.destroy(); output = null;
    const windows = BrowserWindow.getAllWindows().length;
    await assert.rejects(printing.prepareDocument({ paper: 'A5', pages: 2, html: documentHTML('A5') }), /Print layout changed/);
    assert.equal(BrowserWindow.getAllWindows().length, windows);
    output = await printing.prepareDocument({ paper: 'A5', pages: 1,
      html: documentHTML('A5').replace('</body>', '<script>window.untrustedScriptRan=true</script></body>') });
    assert.equal(await output.webContents.executeJavaScript('window.untrustedScriptRan'), undefined);
    output.destroy(); output = null;
    console.log('PASS: A4/A5 document loading, Gujarati text, PDF page counts, large HTML and cleanup after invalid layout.');
    app.exit(0);
  } catch (error) {
    console.error(error);
    output?.destroy();
    app.exit(1);
  }
});
