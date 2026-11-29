const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { SerialPort } = require('serialport');
const { ThermalPrinter, PrinterTypes } = require('node-thermal-printer');

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // Load live app or local
  mainWindow.loadURL('https://app.maharpos.shop');
  // For local: mainWindow.loadURL('http://localhost:3000');
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Auto detect barcode scanner
async function detectScanner() {
  try {
    const ports = await SerialPort.list();
    return ports.find(p => 
      (p.manufacturer && p.manufacturer.toLowerCase().includes('scanner')) ||
      p.vendorId || p.productId
    ) || null;
  } catch (e) {
    return null;
  }
}

// Auto connect thermal printer
async function checkPrinter() {
  try {
    const printer = new ThermalPrinter({
      type: PrinterTypes.EPSON,
      interface: 'usb',
      options: { timeout: 3000 }
    });
    return await printer.isPrinterConnected();
  } catch (e) {
    return false;
  }
}

ipcMain.handle('detect-devices', async () => {
  const scanner = await detectScanner();
  const printerConnected = await checkPrinter();
  return { scanner, printerConnected };
});

ipcMain.handle('print-receipt', async (event, data) => {
  try {
    const printer = new ThermalPrinter({
      type: PrinterTypes.EPSON,
      interface: 'usb'
    });
    printer.alignCenter();
    printer.println('Mahar Mini POS');
    printer.drawLine();
    printer.println(data.text || 'Receipt');
    printer.cut();
    await printer.execute();
    return { success: true };
  } catch (e) {
    return { success: false, error: e.message };
  }
});
