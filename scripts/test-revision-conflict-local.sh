#!/usr/bin/env bash
# TAKT-748: полный клиент и настоящий API на одноразовой локальной PostgreSQL.
# TAKT_PLAYWRIGHT_PATH задаёт установленный playwright (без npm/network).
# TAKT_CONFLICT_BASELINE_REV=61139ea7 возвращает исходный клиент: ожидается exit 1.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$ROOT"
RUN="$(mktemp -d /private/tmp/takt-748-local.XXXXXX)"
PG_PORT="${TAKT_CONFLICT_PG_PORT:-57448}"
API_PORT="${TAKT_CONFLICT_API_PORT:-57449}"
export CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$RUN/target}"
SERVER_TARGET="${TAKT_CONFLICT_SERVER_TARGET:-$RUN/server-target}"
API_PID=""
cleanup() {
  if [[ -n "$API_PID" ]]; then kill "$API_PID" 2>/dev/null || true; wait "$API_PID" 2>/dev/null || true; fi
  if [[ -f "$RUN/pg/postmaster.pid" ]]; then pg_ctl -D "$RUN/pg" -m fast stop >"$RUN/pg-stop.log" 2>&1; fi
  echo "TAKT-748 local logs: $RUN"
}
trap cleanup EXIT
initdb -D "$RUN/pg" -A trust --no-locale -E UTF8 >"$RUN/initdb.log" 2>&1
pg_ctl -D "$RUN/pg" -l "$RUN/postgres.log" -o "-h 127.0.0.1 -p $PG_PORT -k $RUN" start
cargo build -j 2 -p takt-wasm -p takt-wasm-export --profile wasm --target wasm32-unknown-unknown
cargo build -j 2 --manifest-path web/server/Cargo.toml --target-dir "$SERVER_TARGET"
export TAKT_WEB_DIST="$RUN/dist"
bash scripts/build-web.sh
if [[ -n "${TAKT_CONFLICT_BASELINE_REV:-}" ]]; then
  python3 - "$RUN/dist" "$TAKT_CONFLICT_BASELINE_REV" <<'PY'
import pathlib, re, subprocess, sys
root = pathlib.Path(sys.argv[1]); revision = sys.argv[2]
bundle = next((root / 'b').iterdir()).name
for name in ['account.js', 'app.js']:
    target = root / 'b' / bundle / name
    target.write_bytes(subprocess.check_output(['git', 'show', f'{revision}:web/static/{name}']))
    for suffix in ['.gz', '.br']: pathlib.Path(str(target) + suffix).unlink(missing_ok=True)
html = subprocess.check_output(['git', 'show', f'{revision}:web/static/index.html']).decode()
html = re.sub(r'(href|src)="([^"#:/][^":]*)"', lambda m: f'{m[1]}="b/{bundle}/{m[2]}"', html)
(root / 'index.html').write_text(html)
for suffix in ['.gz', '.br']: (root / ('index.html' + suffix)).unlink(missing_ok=True)
PY
  export TAKT_EXPECT_BASELINE_FAILURE=1
fi
TAKT_WEB_DB="postgresql://$(id -un)@127.0.0.1:$PG_PORT/postgres" \
  TAKT_WEB_PORT="$API_PORT" TAKT_WEB_STATIC="$RUN/dist" \
  TAKT_WEB_PROJECTS="$RUN/projects" TAKT_WEB_RATE_LIMIT=200 \
  "$SERVER_TARGET/debug/takt-web-server" >"$RUN/api.log" 2>&1 &
API_PID=$!
export TAKT_CONFLICT_URL="http://127.0.0.1:$API_PORT"
# Ограниченное ожидание готовности, без обращения к внешним хостам.
node --input-type=module -e '
for (let n=0;n<100;n++) {
  try { const r=await fetch(process.env.TAKT_CONFLICT_URL+"/api/public"); if(r.ok) process.exit(0); } catch {}
  await new Promise(resolve=>setTimeout(resolve,100));
}
throw new Error("local API failed to start");'
node web/tests/revision-conflict-browser.mjs
