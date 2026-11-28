#!/bin/sh
# Точный список исключений не распространяется на новые модели и тёзок.
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
HELPER="$ROOT/scripts/example-flags.sh"
LIST="$ROOT/scripts/multiple-writer-examples.txt"
count=0
while IFS= read -r model; do
    case "$model" in ''|'#'*) continue ;; esac
    [ -f "$ROOT/$model" ]
    [ "$(sh "$HELPER" "$model" "$ROOT")" = '--allow-multiple-writers' ]
    [ "$(sh "$HELPER" "$ROOT/$model" "$ROOT")" = '--allow-multiple-writers' ]
    count=$((count + 1))
done < "$LIST"
[ "$count" -eq 6 ]
for model in examples/regulator.takt examples/new_model.takt other/stacker.takt /tmp/stacker.takt; do
    [ -z "$(sh "$HELPER" "$model" "$ROOT")" ]
done
printf 'OK: %s явных исключений, остальные модели проверяются строго.\n' "$count"
