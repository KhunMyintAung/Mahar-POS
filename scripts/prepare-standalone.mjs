import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function prepareStandalone(root) {
  const standalone = join(root, '.next', 'standalone');
  if (!existsSync(join(standalone, 'server.js'))) {
    throw new Error('Standalone server.js is missing. Run npm run build first.');
  }
  const copies = [
    [join(root, 'public'), join(standalone, 'public')],
    [join(root, '.next', 'static'), join(standalone, '.next', 'static')],
  ];
  // Check all inputs before replacing previously bundled assets.
  for (const [source] of copies) {
    if (!existsSync(source)) throw new Error(`Build assets missing: ${source}`);
  }
  for (const [source, destination] of copies) {
    rmSync(destination, { recursive: true, force: true });
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(source, destination, { recursive: true });
  }
  console.log('Standalone public logo/device assets and .next/static CSS/JS/fonts copied.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareStandalone(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
}
