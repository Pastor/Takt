#!/bin/sh
# Явный режим для учебных примеров с несколькими писателями.
# Аргументы: путь модели и, необязательно, корень проверяемого дерева.
set -eu
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
ROOT="${2:-$(dirname "$SCRIPT_DIR")}"
MODEL="$1"
case "$MODEL" in
    "$ROOT"/*) MODEL="${MODEL#"$ROOT"/}" ;;
    ./*) MODEL="${MODEL#./}" ;;
esac
LIST="$SCRIPT_DIR/multiple-writer-examples.txt"
[ -r "$LIST" ] || { echo "Не прочитать $LIST" >&2; exit 1; }
if grep -Fxq -- "$MODEL" "$LIST"; then
    printf '%s\n' '--allow-multiple-writers'
else
    status=$?
    [ "$status" -eq 1 ] || exit "$status"
fi
