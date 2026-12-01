#!/usr/bin/env bash
# Build a native Zed WASI2 component into a new, explicitly named package directory.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ $# != 1 || -e "$1" ]]; then
    echo 'Usage: package.sh NEW_OUTPUT_DIRECTORY (must not exist)' >&2
    exit 2
fi
OUTPUT="$(python3 -c 'import pathlib,sys; print(pathlib.Path(sys.argv[1]).resolve())' "$1")"
# Read Cargo's actual artifact instead of assuming its configured target directory.
ARTIFACT_LOG="$(mktemp)"
trap 'rm -f "$ARTIFACT_LOG"' EXIT
(cd "$ROOT" && cargo build --release --target wasm32-wasip2 --locked --message-format=json) > "$ARTIFACT_LOG"
WASM="$(python3 - "$ARTIFACT_LOG" "$ROOT" <<'PYARTIFACT'
import json
from pathlib import Path
import sys
artifacts = set()
for line in Path(sys.argv[1]).read_text().splitlines():
    message = json.loads(line)
    if (message.get('reason') == 'compiler-artifact'
            and message.get('target', {}).get('name') == 'zed_takt'
            and 'cdylib' in message['target'].get('kind', [])):
        for filename in message.get('filenames', []):
            path = Path(filename)
            if path.suffix == '.wasm':
                artifacts.add((Path(sys.argv[2]) / path).resolve())
if len(artifacts) != 1:
    sys.exit('Expected exactly one zed_takt WASM artifact from Cargo')
artifact = artifacts.pop()
if not artifact.is_file():
    sys.exit('Cargo WASM artifact is missing')
print(artifact)
PYARTIFACT
)"
mkdir -p "$OUTPUT"
cp "$ROOT/extension.toml" "$OUTPUT/"
cp "$WASM" "$OUTPUT/extension.wasm"
cp -R "$ROOT/languages" "$ROOT/palettes" "$OUTPUT/"
mkdir "$OUTPUT/scripts"
cp "$ROOT/scripts/palettes.py" "$OUTPUT/scripts/"
cp "$ROOT/README.md" "$OUTPUT/"
echo "Zed extension package: $OUTPUT"
