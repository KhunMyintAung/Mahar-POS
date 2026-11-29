#!/usr/bin/env bash
# Install a verified GitHub-built Linux bundle on the existing approved VPS.
# Usage: bash install-linux-bundle.sh BUNDLE SHA256 FULL_GIT_SHA
set -Eeuo pipefail
umask 077
ROOT="${APP_ROOT:-/var/www/maharpos}"
BUNDLE="${1:?bundle required}"
SUM="${2:?sha256 required}"
COMMIT="${3:?full Git SHA required}"
[[ "$ROOT" = /* && "$SUM" =~ ^[0-9a-fA-F]{64}$ && "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || exit 2
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
DB_HELPER="$SCRIPT_DIR/production-db.cjs"
[[ -f "$DB_HELPER" && -f "$BUNDLE" && -d "$ROOT/app" && -d "$ROOT/prisma" && -f "$ROOT/shared.env" && -f "$ROOT/ecosystem.config.cjs" ]]
command -v pg_dump >/dev/null
command -v pg_restore >/dev/null
command -v pm2 >/dev/null
# Refuse a truncated/corrupt upload or an archive escaping the two release directories.
[[ "$(sha256sum "$BUNDLE" | awk '{print $1}')" = "${SUM,,}" ]]
tar -tzf "$BUNDLE" | awk '
  /^\// || /(^|\/)\.\.($|\/)/ { bad=1 }
  !/^(app|prisma)(\/|$)/ { bad=1 }
  END { exit bad ? 1 : 0 }
'
FREE_KB=$(df -Pk "$ROOT" | awk 'NR==2 {print $4}')
[[ "$FREE_KB" -ge 1048576 ]] || { echo 'At least 1 GiB free disk required before backup/install.' >&2; exit 1; }
STAMP="$(date -u +%Y%m%dT%H%M%SZ)-${COMMIT:0:12}"
BACKUP="$ROOT/backups/$STAMP"
STAGE="$ROOT/incoming/stage-$STAMP"
mkdir -p "$BACKUP" "$STAGE"
chmod 700 "$BACKUP" "$STAGE"
APP_MOVED=0
PRISMA_MOVED=0
STOPPED=0
rollback() {
  status=$?
  trap - ERR
  set +e
  echo "Deployment failed; backups retained in $BACKUP. Database is not destructively restored." >&2
  if [[ "$APP_MOVED" = 1 ]]; then
    [[ ! -d "$ROOT/app" ]] || mv "$ROOT/app" "$BACKUP/failed-app"
    mv "$BACKUP/app" "$ROOT/app"
  fi
  if [[ "$PRISMA_MOVED" = 1 ]]; then
    [[ ! -d "$ROOT/prisma" ]] || mv "$ROOT/prisma" "$BACKUP/failed-prisma"
    mv "$BACKUP/prisma" "$ROOT/prisma"
  fi
  if [[ "$STOPPED" = 1 ]]; then
    (cd "$ROOT" && pm2 startOrReload ecosystem.config.cjs --update-env >/dev/null)
  fi
  exit "${status:-1}"
}
trap rollback ERR

tar -xzf "$BUNDLE" -C "$STAGE"
[[ "$(cat "$STAGE/app/RELEASE")" = "commit $COMMIT" ]]
[[ -f "$STAGE/app/server.js" && -f "$STAGE/app/public/mahar-pos-logo.svg" && -f "$STAGE/app/public/device/engine.js" && -d "$STAGE/app/.next/static" ]]
if find "$STAGE" -type f -name '.env*' ! -name '.env.example' | grep -q .; then
  echo 'Refusing a release containing an environment-secret file.' >&2
  exit 1
fi
cp "$ROOT/app/RELEASE" "$BACKUP/previous-RELEASE"
# Preserve private recovery copies BEFORE any schema updates.
tar -czf "$BACKUP/app-before.tar.gz" -C "$ROOT" app prisma ecosystem.config.cjs
node "$DB_HELPER" backup "$ROOT" "$BACKUP/database.dump.partial"
pg_restore --list "$BACKUP/database.dump.partial" >/dev/null
mv "$BACKUP/database.dump.partial" "$BACKUP/database.dump"
sha256sum "$BACKUP/database.dump" > "$BACKUP/database.dump.sha256"
printf 'commit %s\nbundle-sha256 %s\n' "$COMMIT" "${SUM,,}" > "$BACKUP/new-release"
# All release migrations must be reviewed for backward-compatible/additive behavior.
# A failure stops here; the old app continues running and no schema reset is attempted.
node "$DB_HELPER" migrate "$ROOT" "$STAGE/prisma/schema.prisma"

cd "$ROOT"
pm2 stop maharpos >/dev/null
STOPPED=1
mv "$ROOT/app" "$BACKUP/app"
APP_MOVED=1
mv "$STAGE/app" "$ROOT/app"
mv "$ROOT/prisma" "$BACKUP/prisma"
PRISMA_MOVED=1
mv "$STAGE/prisma" "$ROOT/prisma"
pm2 startOrReload ecosystem.config.cjs --update-env >/dev/null
HEALTHY=0
for attempt in $(seq 1 45); do
  if curl -fsS http://127.0.0.1:3020/api/health | node -e 'let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{try{const j=JSON.parse(s);process.exit(j.ok===true&&j.db==="up"?0:1)}catch{process.exit(1)}})'; then
    HEALTHY=1
    break
  fi
  sleep 1
 done
[[ "$HEALTHY" = 1 ]]
[[ "$(cat "$ROOT/app/RELEASE")" = "commit $COMMIT" ]]
pm2 save >/dev/null
trap - ERR
rmdir "$STAGE"
printf 'Healthy release: %s\nPrivate app/database recovery: %s\n' "$COMMIT" "$BACKUP"
