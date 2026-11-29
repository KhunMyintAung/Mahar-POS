import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

// All commands and data are mock fixtures; this never contacts a real server/database.
if (process.platform === 'win32') {
  console.log('Linux installer integration tests run in Linux CI (not Windows).');
} else {
  const base = mkdtempSync(join(tmpdir(), 'mahar-installer-test-'));
  const installer = resolve(dirname(fileURLToPath(import.meta.url)), 'install-linux-bundle.sh');
  const commit = 'a'.repeat(40);
  const oldCommit = 'b'.repeat(40);
  function put(path, content, mode) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, { mode });
  }
  function fixture(name, extra = {}) {
    const dir = join(base, name);
    const root = join(dir, 'live');
    const bundleRoot = join(dir, 'bundle');
    const bin = join(dir, 'bin');
    mkdirSync(bin, { recursive: true });
    put(join(root, 'app/RELEASE'), `commit ${oldCommit}\n`);
    put(join(root, 'app/server.js'), '// previous working app\n');
    put(join(root, 'prisma/schema.prisma'), '// previous schema\n');
    put(join(root, 'ecosystem.config.cjs'), 'module.exports = {};\n');
    put(join(root, 'shared.env'), 'DATABASE_URL=postgresql://test:mock-password@example.invalid/test\n');
    put(join(root, 'tools/node_modules/dotenv/lib/main.js'), 'exports.parse=b=>Object.fromEntries(String(b).trim().split("\\n").map(l=>{const n=l.indexOf("=");return [l.slice(0,n),l.slice(n+1)]}));\n');
    put(join(root, 'tools/node_modules/prisma/build/index.js'), 'process.exit(process.env.FAIL_MIGRATION==="1" ? 1 : 0);\n');
    for (const file of ['server.js', 'public/mahar-pos-logo.svg', 'public/device/engine.js', '.next/static/style.css']) {
      put(join(bundleRoot, 'app', file), '// release fixture\n');
    }
    put(join(bundleRoot, 'app/RELEASE'), `commit ${extra.wrongRelease ? oldCommit : commit}\n`);
    put(join(bundleRoot, 'prisma/schema.prisma'), '// new schema\n');
    if (extra.secret) put(join(bundleRoot, 'app/.env.production'), 'DO_NOT_SHIP=fixture\n');
    put(join(bin, 'pg_dump'), '#!/usr/bin/env bash\nset -e\nwhile [[ $# -gt 0 ]]; do if [[ "$1" = "--file" ]]; then printf "mock custom dump" > "$2"; exit 0; fi; shift; done\nexit 1\n', 0o755);
    put(join(bin, 'pg_restore'), '#!/usr/bin/env bash\nexit 0\n', 0o755);
    put(join(bin, 'pm2'), '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$APP_ROOT/pm2.log"\n', 0o755);
    put(join(bin, 'curl'), '#!/usr/bin/env bash\nif [[ "${FAIL_HEALTH:-0}" = 1 ]]; then exit 22; fi\nprintf \'{"ok":true,"db":"up"}\\n\'\n', 0o755);
    put(join(bin, 'sleep'), '#!/usr/bin/env bash\nexit 0\n', 0o755);
    const bundle = join(dir, 'release.tar.gz');
    const archive = spawnSync('tar', ['-czf', bundle, '-C', bundleRoot, 'app', 'prisma']);
    assert.equal(archive.status, 0);
    const sum = createHash('sha256').update(readFileSync(bundle)).digest('hex');
    const result = spawnSync('bash', [installer, bundle, extra.badChecksum ? '0'.repeat(64) : sum, commit], {
      env: { ...process.env, APP_ROOT: root, PATH: `${bin}:${process.env.PATH}`, FAIL_MIGRATION: extra.migrateFail ? '1' : '0', FAIL_HEALTH: extra.healthFail ? '1' : '0' },
      encoding: 'utf8', timeout: 30000,
    });
    assert.ok(!`${result.stdout}${result.stderr}`.includes('mock-password'), 'Credentials must not be printed');
    const current = readFileSync(join(root, 'app/RELEASE'), 'utf8').trim();
    if (Object.keys(extra).length === 0) {
      assert.equal(result.status, 0, result.stderr);
      assert.equal(current, `commit ${commit}`);
      const backup = join(root, 'backups', readdirSync(join(root, 'backups'))[0]);
      assert.ok(existsSync(join(backup, 'database.dump')));
      assert.equal(readFileSync(join(backup, 'app/RELEASE'), 'utf8').trim(), `commit ${oldCommit}`);
    } else {
      assert.notEqual(result.status, 0);
      assert.equal(current, `commit ${oldCommit}`, 'Failed release must not replace the working app');
      if (extra.migrateFail || extra.secret || extra.wrongRelease || extra.badChecksum) {
        assert.ok(!existsSync(join(root, 'pm2.log')), 'Pre-install failure must not stop the live app');
      }
      if (extra.healthFail) {
        assert.match(readFileSync(join(root, 'pm2.log'), 'utf8'), /startOrReload/);
        assert.equal(readFileSync(join(root, 'prisma/schema.prisma'), 'utf8'), '// previous schema\n');
      }
    }
    console.log(`PASS Linux installer: ${name}`);
  }
  try {
    fixture('healthy-release');
    fixture('bad-checksum', { badChecksum: true });
    fixture('wrong-release-sha', { wrongRelease: true });
    fixture('environment-file-rejected', { secret: true });
    fixture('migration-fails-closed', { migrateFail: true });
    fixture('health-failure-restores-app', { healthFail: true });
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}
