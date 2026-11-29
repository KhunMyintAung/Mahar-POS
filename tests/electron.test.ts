import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const { getAppURL, isTrustedURL, isExternalURL } = require('../electron/runtime.cjs');

function bootDesktop() {
  const handlers = new Map();
  const windows: MockWindow[] = [];
  const app = Object.assign(new EventEmitter(), {
    whenReady: () => Promise.resolve(),
    getPath: () => resolve('.desktop-check/profile'),
    setAppUserModelId: vi.fn(),
    quit: vi.fn(),
  });
  class MockWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler: vi.fn() });
    loadURL = vi.fn(() => Promise.resolve());
    loadFile = vi.fn(() => Promise.resolve());
    setMenuBarVisibility = vi.fn();
    show = vi.fn();
    constructor(public options: Record<string, unknown>) { super(); windows.push(this); }
    static getAllWindows() { return windows; }
  }
  const electron = { app, BrowserWindow: MockWindow, ipcMain: { handle: (name: string, handler: unknown) => handlers.set(name, handler) },
    shell: { openExternal: vi.fn(() => Promise.resolve()) }, nativeImage: { createFromPath: vi.fn(() => ({})) } };
  const source = readFileSync(resolve('electron/main.js'), 'utf8');
  vm.runInNewContext(source, {
    require: (name: string) => {
      if (name === 'electron') return electron;
      if (name === './runtime.cjs') return { getAppURL: () => getAppURL([], {}), isTrustedURL, isExternalURL };
      if (name === 'node:fs') return { mkdirSync: vi.fn(), appendFileSync: vi.fn() };
      if (name === 'serialport' || name === 'node-thermal-printer') throw new Error('Optional driver missing');
      return require(name);
    },
    __dirname: resolve('electron'), process: { platform: 'win32' }, console: { error: vi.fn() },
  });
  return { app, windows, handlers, electron };
}

describe('desktop URL configuration', () => {
  it('uses the live app by default and supports an explicit local dev URL', () => {
    expect(getAppURL([], {})).toBe('https://app.maharpos.shop/');
    expect(getAppURL(['--app-url=http://127.0.0.1:3456'], {})).toBe('http://127.0.0.1:3456/');
    expect(getAppURL([], { MAHAR_APP_URL: 'https://example.com/login' })).toBe('https://example.com/login');
  });
  it('rejects file URLs, JavaScript, embedded credentials and remote plain HTTP', () => {
    for (const url of ['file:///C:/app.html', 'javascript:alert(1)', 'http://example.com', 'https://name:secret@example.com']) {
      expect(() => getAppURL([], { MAHAR_APP_URL: url })).toThrow();
    }
  });
  it('does not trust hostname lookalikes or arbitrary external protocols', () => {
    expect(isTrustedURL('https://app.maharpos.shop/login', getAppURL([], {}))).toBe(true);
    expect(isTrustedURL('https://app.maharpos.shop.evil.test/', getAppURL([], {}))).toBe(false);
    expect(isExternalURL('file:///C:/test')).toBe(false);
    expect(isExternalURL('https://maharpos.shop')).toBe(true);
  });
});

describe('desktop startup regression', () => {
  it('opens the UI without serialport or a native printer driver', async () => {
    const { windows, handlers } = bootDesktop();
    await Promise.resolve();
    const win = windows[0];
    expect(win.loadURL).toHaveBeenCalledWith('https://app.maharpos.shop/');
    const preferences = win.options.webPreferences;
    expect(preferences).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true });
    const event = { sender: win.webContents, senderFrame: { parent: null, url: 'https://app.maharpos.shop/login' } };
    expect(await handlers.get('detect-devices')(event)).toEqual({ scanner: null, scannerAvailable: false, printerConnected: false });
  });
  it('blocks native IPC from foreign origins, subframes and invalid print data', async () => {
    const { windows, handlers } = bootDesktop();
    await Promise.resolve();
    const win = windows[0];
    const foreign = { sender: win.webContents, senderFrame: { parent: null, url: 'https://evil.test' } };
    await expect(handlers.get('detect-devices')(foreign)).rejects.toThrow('Untrusted');
    const child = { sender: win.webContents, senderFrame: { parent: {}, url: 'https://app.maharpos.shop/login' } };
    await expect(handlers.get('detect-devices')(child)).rejects.toThrow('Untrusted');
    const trusted = { sender: win.webContents, senderFrame: { parent: null, url: 'https://app.maharpos.shop/login' } };
    expect(await handlers.get('print-receipt')(trusted, null)).toMatchObject({ success: false });
  });
  it('shows a local connection page for main-frame errors, not cancelled loads or iframe errors', async () => {
    const { windows } = bootDesktop();
    await Promise.resolve();
    const win = windows[0];
    win.webContents.emit('did-fail-load', {}, -3, '', '', true);
    win.webContents.emit('did-fail-load', {}, -105, '', '', false);
    expect(win.loadFile).not.toHaveBeenCalled();
    win.webContents.emit('did-fail-load', {}, -105, '', '', true);
    expect(win.loadFile).toHaveBeenCalledWith(resolve('electron/error.html'));
  });
});
