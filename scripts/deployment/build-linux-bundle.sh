#!/usr/bin/env bash
# Native Linux fallback when the owner cannot dispatch the existing GitHub workflow.
# Build only; NEVER reads production shared.env, migrates, restarts or installs the app.
# Usage: bash build-linux-bundle.sh SOURCE_TAR_GZ SOURCE_SHA256 FULL_GIT_SHA OUTPUT_DIR
set -Eeuo pipefail
umask 077
ARCHIVE="${1:?source archive required}"
SUM="${2:?source SHA256 required}"
COMMIT="${3:?full source Git SHA required}"
OUT="${4:?absolute output directory required}"
[[ "$(uname -s)" = Linux && "$OUT" = /* && "$SUM" =~ ^[0-9a-f]{64}$ && "$COMMIT" =~ ^[0-9a-f]{40}$ ]]
node -e 'if(Number(process.versions.node.split(".")[0])<22)process.exit(1)'
[[ "$(sha256sum "$ARCHIVE" | awk '{print $1}')" = "$SUM" ]]
[[ "$(gzip -dc "$ARCHIVE" | git get-tar-commit-id)" = "$COMMIT" ]]
tar -tzf "$ARCHIVE" | awk '
  /^\// || /(^|\/)\.\.($|\/)/ { bad=1 }
  /(^|\/)\.env[^/]*$/ && !/(^|\/)\.env\.example$/ { bad=1 }
  END { exit bad ? 1 : 0 }
'
[[ $(df -Pk "$(dirname "$OUT")" | awk 'NR==2 {print $4}') -ge 2097152 ]] || { echo 'At least 2 GiB free disk required for native build.' >&2; exit 1; }
mkdir -p "$OUT"
chmod 700 "$OUT"
[[ ! -e "$OUT/source" && ! -e "$OUT/bundle" ]]
renice -n 19 $$ >/dev/null
ionice -c3 -p $$
mkdir "$OUT/source"
tar -xzf "$ARCHIVE" -C "$OUT/source"
cd "$OUT/source"
# Only non-production placeholders, scoped to this finite build.
export DATABASE_URL='postgresql://build:build@127.0.0.1:5432/build'
export AUTH_SECRET='release-build-placeholder-not-production-20261129'
export ELECTRON_SKIP_BINARY_DOWNLOAD=1 NEXT_TELEMETRY_DISABLED=1
export NODE_OPTIONS="--max-old-space-size=${BUILD_HEAP_MB:-1536}"
unset NEXT_SKIP_TYPECHECK
printf 'Native build source: %s\n' "$COMMIT"
node --version
npm --version
npm ci --include=dev --no-audit --no-fund
npm test -- --maxWorkers=1
npm run lint
node scripts/deployment/test-installer.mjs
# Full Prisma + device + Next typecheck/build + public/static copy; no skip flags.
npm run build
mkdir -p "$OUT/bundle"
cp -a .next/standalone "$OUT/bundle/app"
# Guarantee public/ in the bundle even if standalone tracing left a partial
# public folder: replace it wholesale instead of merging/nesting into it.
rm -rf "$OUT/bundle/app/public"
cp -a public "$OUT/bundle/app/public"
cp -a prisma "$OUT/bundle/prisma"
mkdir -p "$OUT/bundle/app/sites"
cp -a sites/. "$OUT/bundle/app/sites/"
printf 'commit %s\n' "$COMMIT" > "$OUT/bundle/app/RELEASE"
APP="$OUT/bundle/app"
[[ -f "$APP/sites/maharpos.shop/index.html" && -f "$APP/server.js" && -f "$APP/public/mahar-mark.png" && -f "$APP/public/mahar-icon-192.png" && -f "$APP/public/mahar-icon-512.png" && -f "$APP/public/manifest.webmanifest" && -f "$APP/public/sw.js" && -f "$APP/public/mahar-pos-official-logo.png" && -f "$APP/public/mahar-pos-logo.svg" && -f "$APP/public/device/engine.js" && -f "$APP/public/device/manifest.json" && -d "$APP/.next/static" ]]
if find "$OUT/bundle" -type f -name '.env*' ! -name '.env.example' | grep -q .; then
  echo 'Refusing a bundle with an environment file.' >&2
  exit 1
fi
node - "$APP/node_modules/.prisma/client/libquery_engine-debian-openssl-3.0.x.so.node" <<'NODE'
const fs = require('node:fs');
if (fs.readFileSync(process.argv[2]).subarray(0, 4).toString('hex') !== '7f454c46') throw new Error('Linux ELF Prisma engine required');
NODE
tar -czf "$OUT/release.tar.gz" -C "$OUT/bundle" app prisma
(cd "$OUT" && sha256sum release.tar.gz > release.tar.gz.sha256)
printf 'commit %s\nsource-sha256 %s\nbuilt-on Linux\nnode %s\nchecks tests/lint/mock-installer/full-build passed\n' "$COMMIT" "$SUM" "$(node --version)" > "$OUT/build-provenance.txt"
# Only our generated cache, not another project's or live files.
rm -rf "$OUT/source/.next/cache"
printf 'Native Linux bundle ready: %s/release.tar.gz\n' "$OUT"
