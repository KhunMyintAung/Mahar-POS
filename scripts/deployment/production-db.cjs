#!/usr/bin/env node
// Run on the existing Linux VPS only. Never print the database URL or credentials.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [action, root, target] = process.argv.slice(2);
if (!['backup', 'migrate'].includes(action) || !root || !target || !path.isAbsolute(root)) {
  console.error('Usage: production-db.cjs backup|migrate APP_ROOT OUTPUT_OR_SCHEMA');
  process.exit(2);
}
const dotenv = require(path.join(root, 'tools/node_modules/dotenv/lib/main.js'));
const cfg = dotenv.parse(fs.readFileSync(path.join(root, 'shared.env')));
if (!cfg.DATABASE_URL) throw new Error('Production DATABASE_URL is missing');
const env = { ...process.env, ...cfg };
let child;
if (action === 'backup') {
  const url = new URL(cfg.DATABASE_URL);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Expected PostgreSQL');
  Object.assign(env, {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
  });
  if (url.searchParams.has('sslmode')) env.PGSSLMODE = url.searchParams.get('sslmode');
  child = spawnSync('pg_dump', ['--format=custom', '--file', target], { env, stdio: 'inherit' });
} else {
  child = spawnSync(process.execPath, [
    path.join(root, 'tools/node_modules/prisma/build/index.js'),
    'migrate', 'deploy', '--schema', target,
  ], { cwd: root, env, stdio: 'inherit' });
}
if (child.error) {
  console.error('Could not start production database command:', child.error.code || 'unknown');
  process.exit(1);
}
process.exit(child.status ?? 1);
