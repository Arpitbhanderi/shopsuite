const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('ShopSuiteDesktop', {
  enablePhoneAccess: () => ipcRenderer.invoke('enable-phone-access'),
  printDocument: request => ipcRenderer.invoke('print-document', request),
  saveDocumentPDF: request => ipcRenderer.invoke('save-document-pdf', request),
  saveDailyBackup: json => ipcRenderer.invoke('save-daily-backup', json),
});
