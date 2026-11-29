// Run with: electron scripts/desktop/smoke.cjs [--offline]
// Test-only profile; never reads or modifies a user's real POS session.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..', '..');
const out = path.join(root, '.desktop-check');
fs.mkdirSync(out, { recursive: true });
const offline = process.argv.includes('--offline');
const thai = process.argv.includes('--thai');
app.setPath('userData', path.join(out, thai ? 'profile-thai' : 'profile'));
const testUrl = process.argv.find((arg) => arg.startsWith('--url='))?.slice(6);
if (offline) process.argv.push('--app-url=http://127.0.0.1:59998');
else process.argv.push(`--app-url=${testUrl || 'https://app.maharpos.shop/login'}`);
require('../../electron/main.js');
const timeout = setTimeout(() => { console.error('Smoke test timed out'); app.exit(1); }, 60000);
app.whenReady().then(() => {
  const win = BrowserWindow.getAllWindows()[0];
  let checking = false;
  let thaiPrepared = false;
  win.webContents.on('did-finish-load', async () => {
    if (checking) return;
    const url = win.webContents.getURL();
    if (offline && !url.startsWith('file:')) return;
    checking = true;
    try {
      if (thai && !thaiPrepared) {
        await win.webContents.executeJavaScript('localStorage.setItem("wn-language", "th")');
        thaiPrepared = true;
        checking = false;
        win.webContents.reload();
        return;
      }
      const result = await win.webContents.executeJavaScript(`(async () => {
        await document.fonts.ready;
        const deadline = Date.now() + 5000;
        while (${thai} && document.documentElement.lang !== 'th' && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
        await Promise.all(Array.from(document.images).map(img => img.complete ? Promise.resolve() : new Promise(r => { img.onload = r; img.onerror = r; })));
        return { url: location.href, title: document.title, stylesheets: document.styleSheets.length,
          bridge: typeof window.maharDevices?.detectDevices,
          images: Array.from(document.images).map(img => ({ src: img.getAttribute('src'), alt: img.alt, loaded: img.complete && img.naturalWidth > 0 })),
          htmlLang: document.documentElement.lang,
          bodyText: document.body.innerText.slice(0, 500),
          retry: Boolean(document.querySelector('#retry')) };
      })()`);
      const name = offline ? 'offline' : thai ? 'thai' : 'live';
      const image = await win.webContents.capturePage();
      fs.writeFileSync(path.join(out, `smoke-${name}.png`), image.toPNG());
      fs.writeFileSync(path.join(out, `smoke-${name}.json`), JSON.stringify(result, null, 2));
      console.log(JSON.stringify(result, null, 2));
      const logo = result.images.find((img) => /mahar-pos-logo|mahar-mark|icon.png/.test(img.src || '') || /Mahar/i.test(img.alt || ''));
      if (!logo || !logo.loaded || result.bridge !== 'function' || result.stylesheets < 1) throw new Error('Logo, styles or preload bridge is missing.');
      if (offline !== result.retry) throw new Error('Unexpected connection error state.');
      if (thai && (result.htmlLang !== 'th' || !/[\u0e00-\u0e7f]/.test(result.bodyText))) throw new Error('Thai language did not render.');
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) { console.error(error); clearTimeout(timeout); app.exit(1); }
  });
});
