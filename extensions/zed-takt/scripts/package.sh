#!/usr/bin/env bash
# Build a native Zed WASI2 component into a new, explicitly named package directory.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ $# != 1 || -e "$1" ]]; then
    echo 'Usage: package.sh NEW_OUTPUT_DIRECTORY (must not exist)' >&2
    exit 2
fi
OUTPUT="$(python3 -c 'import pathlib,sys; print(pathlib.Path(sys.argv[1]).resolve())' "$1")"
(cd "$ROOT" && cargo build --release --target wasm32-wasip2 --locked)
mkdir -p "$OUTPUT"
cp "$ROOT/extension.toml" "$ROOT/target/wasm32-wasip2/release/zed_takt.wasm" "$OUTPUT/"
mv "$OUTPUT/zed_takt.wasm" "$OUTPUT/extension.wasm"
cp -R "$ROOT/languages" "$ROOT/palettes" "$OUTPUT/"
mkdir "$OUTPUT/scripts"
cp "$ROOT/scripts/palettes.py" "$OUTPUT/scripts/"
cp "$ROOT/README.md" "$OUTPUT/"
echo "Zed extension package: $OUTPUT"
