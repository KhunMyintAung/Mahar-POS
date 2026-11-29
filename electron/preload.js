const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('maharDevices', {
  detectDevices: () => ipcRenderer.invoke('detect-devices'),
  printReceipt: (data) => ipcRenderer.invoke('print-receipt', data),
  retryApp: () => ipcRenderer.invoke('retry-app')
});
