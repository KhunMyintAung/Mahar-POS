const { app, BrowserWindow, ipcMain, shell, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { getAppURL, isTrustedURL, isExternalURL } = require('./runtime.cjs');

let mainWindow;
let appURL;
const errorURL = pathToFileURL(path.join(__dirname, 'error.html')).href;

function log(message) {
  console.error(`[Mahar POS] ${message}`);
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.appendFileSync(path.join(app.getPath('userData'), 'desktop.log'), `${new Date().toISOString()} ${message}\n`);
  } catch { /* Logging must never prevent the UI from opening. */ }
}

function trustedSender(event, allowErrorPage = false) {
  return mainWindow && event.sender === mainWindow.webContents && event.senderFrame &&
    !event.senderFrame.parent && (isTrustedURL(event.senderFrame.url, appURL) ||
      (allowErrorPage && event.senderFrame.url === errorURL));
}

async function loadApp() {
  try { await mainWindow.loadURL(appURL); }
  catch (error) { log(`App load failed: ${error.code || 'NETWORK_ERROR'}`); }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    title: 'Mahar Mini POS',
    icon: nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')),
    backgroundColor: '#ffffff',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // Ignore cancelled navigations and iframe failures.
    log(`Main page failed to load (${code}). Check internet access and MAHAR_APP_URL.`);
    mainWindow.loadFile(path.join(__dirname, 'error.html')).catch(() => {
      log('Unable to display the connection error page.');
      if (mainWindow) mainWindow.show();
    });
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => log(`Renderer stopped: ${details.reason}`));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isTrustedURL(url, appURL)) return;
    event.preventDefault();
    if (isExternalURL(url)) shell.openExternal(url).catch(() => log('Unable to open external link.'));
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Receipt previews use window.open('') / about:blank and write their own document.
    // These children have no native device bridge, even when they share the app origin.
    if (url === 'about:blank' || isTrustedURL(url, appURL)) {
      return { action: 'allow', overrideBrowserWindowOptions: {
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, preload: undefined },
      } };
    }
    if (isExternalURL(url)) shell.openExternal(url).catch(() => log('Unable to open external link.'));
    return { action: 'deny' };
  });
  void loadApp();
}

// Native hardware drivers are optional. A missing driver must not crash the entire UI.
async function detectScanner() {
  try {
    const { SerialPort } = require('serialport');
    const ports = await SerialPort.list();
    return { scanner: ports.find((port) => /scanner|barcode/i.test(port.manufacturer || '')) || null,
      scannerAvailable: true };
  } catch {
    return { scanner: null, scannerAvailable: false };
  }
}

async function checkPrinter() {
  try {
    const { ThermalPrinter, PrinterTypes } = require('node-thermal-printer');
    const printer = new ThermalPrinter({ type: PrinterTypes.EPSON, interface: 'usb', options: { timeout: 3000 } });
    return await printer.isPrinterConnected();
  } catch { return false; }
}

ipcMain.handle('detect-devices', async (event) => {
  if (!trustedSender(event)) throw new Error('Untrusted device request.');
  const [scanner, printerConnected] = await Promise.all([detectScanner(), checkPrinter()]);
  return { ...scanner, printerConnected };
});

ipcMain.handle('print-receipt', async (event, data) => {
  if (!trustedSender(event)) throw new Error('Untrusted print request.');
  if (!data || typeof data.text !== 'string' || data.text.length > 100000) {
    return { success: false, error: 'Receipt text is required (maximum 100,000 characters).' };
  }
  try {
    const { ThermalPrinter, PrinterTypes } = require('node-thermal-printer');
    const printer = new ThermalPrinter({ type: PrinterTypes.EPSON, interface: 'usb' });
    printer.alignCenter();
    printer.println('Mahar Mini POS');
    printer.drawLine();
    printer.println(data.text);
    printer.cut();
    await printer.execute();
    return { success: true };
  } catch (error) { return { success: false, error: error.message }; }
});

ipcMain.handle('retry-app', async (event) => {
  if (!trustedSender(event, true)) throw new Error('Untrusted retry request.');
  await loadApp();
});

app.whenReady().then(() => {
  app.setAppUserModelId('shop.maharpos.desktop');
  try { appURL = getAppURL(); }
  catch { log('Invalid MAHAR_APP_URL; using the official HTTPS app.'); appURL = getAppURL([], {}); }
  createWindow();
}).catch(() => { log('Desktop startup failed.'); app.quit(); });

app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
