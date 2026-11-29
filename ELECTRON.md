# Mahar Mini POS - Electron Desktop App

## Setup

```bash
npm install
npm run electron
```

## Features

- Loads https://app.maharpos.shop
- Auto-detect barcode scanner (serial)
- Auto-check thermal printer (USB ESC/POS)
- Print receipt via IPC

## Usage in React

```js
// In any component
if (window.maharDevices) {
  const devices = await window.maharDevices.detectDevices();
  console.log(devices);
}
```

## Notes

- Native modules require `electron-rebuild` (runs on postinstall)
- For local development, change loadURL in main.js to http://localhost:3000
- USB printers and scanners need proper drivers on the host OS
