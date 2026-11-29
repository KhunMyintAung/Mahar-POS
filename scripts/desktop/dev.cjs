const { spawn, spawnSync } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const root = path.resolve(__dirname, '..', '..');
const port = Number(process.env.MAHAR_DEV_PORT || 3000);
let server;
let desktop;
let stopping = false;

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of [desktop, server]) {
    if (!child || child.exitCode !== null || !child.pid) continue;
    if (process.platform === 'win32') {
      // Only trees spawned by this runner; do not kill unrelated Node/Electron apps.
      spawnSync('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else child.kill();
  }
  process.exitCode = code;
}

function available() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.setTimeout(500);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => { socket.destroy(); resolve(false); });
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
  });
}

async function main() {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid MAHAR_DEV_PORT.');
  if (await available()) throw new Error(`Port ${port} is occupied. Set MAHAR_DEV_PORT to a free port.`);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  server = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'dev', '--hostname', '127.0.0.1', '--port', String(port)], { cwd: root, stdio: 'inherit', env });
  server.once('error', (error) => { console.error(error); stop(1); });
  server.once('exit', (code) => { if (!stopping) stop(code || 1); });
  const deadline = Date.now() + 120000;
  while (!stopping && Date.now() < deadline) {
    if (await available()) {
      desktop = spawn(require('electron'), [path.join(root, 'electron/main.js'), `--app-url=http://127.0.0.1:${port}`], { cwd: root, stdio: 'inherit', env });
      desktop.once('error', (error) => { console.error(error); stop(1); });
      desktop.once('exit', (code) => stop(code || 0));
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  if (!stopping) throw new Error('Next.js did not start within 120 seconds.');
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
main().catch((error) => { console.error(error.message); stop(1); });
