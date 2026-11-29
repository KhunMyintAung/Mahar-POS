const { spawnSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '..', '..');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const urlArg = process.argv.find((arg) => arg.startsWith('--url='));
for (const args of [['--offline'], [], ['--thai']]) {
  const extra = urlArg && !args.includes('--offline') ? [urlArg] : [];
  const result = spawnSync(require('electron'), [path.join(__dirname, 'smoke.cjs'), ...args, ...extra], {
    cwd: root, env, stdio: 'inherit', timeout: 90000,
  });
  if (result.error) console.error(result.error);
  if (result.status !== 0) { process.exitCode = result.status || 1; break; }
}
