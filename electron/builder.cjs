// Only the desktop client is packaged. Never ship the web server, .env or database credentials.
module.exports = {
  appId: 'shop.maharpos.desktop',
  productName: 'Mahar Mini POS',
  // "release" collides with the server's optional "RELEASE" file on Windows.
  directories: { app: 'electron', output: 'build/windows', buildResources: 'electron/assets' },
  files: ['main.js', 'preload.js', 'runtime.cjs', 'error.html', 'error-retry.js', 'assets/**/*', 'package.json'],
  asar: true,
  win: {
    icon: 'electron/assets/icon.ico',
    target: [{ target: 'portable', arch: ['x64'] }],
    artifactName: 'Mahar-Mini-POS-${version}-${arch}.${ext}',
  },
  nsis: {
    artifactName: 'Mahar-Mini-POS-Setup-${version}-${arch}.${ext}',
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Mahar Mini POS',
  },
};
