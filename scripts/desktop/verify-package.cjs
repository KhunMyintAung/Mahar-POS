const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
const { NtExecutable, NtExecutableResource } = require('pe-library');
const root = path.resolve(__dirname, '..', '..');
const exe = path.join(root, 'build/windows/Mahar-Mini-POS-0.1.0-x64.exe');
const archive = path.join(root, 'build/windows/win-unpacked/resources/app.asar');
const files = asar.listPackage(archive).map((file) => file.replace(/\\/g, '/'));
for (const file of ['/main.js', '/preload.js', '/runtime.cjs', '/error.html', '/error-retry.js', '/assets/icon.png', '/assets/icon.ico']) {
  if (!files.includes(file)) throw new Error(`Packaged file missing: ${file}`);
}
if (files.some((file) => /(^|\/)\.env($|\.)/.test(file))) throw new Error('A secret env file was packaged!');
const data = fs.readFileSync(exe);
const parsed = NtExecutable.from(data, { ignoreCert: true });
const resources = NtExecutableResource.from(parsed);
const icons = resources.entries.filter((entry) => entry.type === 3 || entry.type === 14);
if (!icons.length) throw new Error('Windows executable icon resources are missing.');
console.log(JSON.stringify({ executable: exe, bytes: data.length, windowsIconResources: icons.length,
  bundledLogo: true, bundledErrorPage: true, secretsIncluded: false }, null, 2));
