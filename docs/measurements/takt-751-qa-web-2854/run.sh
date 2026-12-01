#!/bin/bash
set -u
export TAKT_PLAYWRIGHT_PATH=/Users/pastor/.npm/_npx/e41f203b7505f1fb/node_modules/playwright
export TAKT_CHROMIUM='/Users/pastor/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell'
export CARGO_TARGET_DIR="$PWD/target/qa-2854" CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2
export PATH="/Users/pastor/.local/share/takt-verification-tools/bin:$PATH"
for name in "$@"; do
 export TAKT_UI_ARTIFACTS="/private/tmp/takt-2854-qa-web/$name"
 mkdir -p "$TAKT_UI_ARTIFACTS"
 node "/private/tmp/takt-2854-qa-web/$name.mjs" /private/tmp >"$TAKT_UI_ARTIFACTS/run.log" 2>&1
 result=$?
 echo "$name exit=$result"
 tail -12 "$TAKT_UI_ARTIFACTS/run.log"
done
