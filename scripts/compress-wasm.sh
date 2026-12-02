#!/bin/sh
# Запускается в отдельной стадии образа после immutable merge, не на хосте.
# Все версии сжимаются заново из сохранённых исходных файлов: прежние sidecar
# могли отсутствовать либо не соответствовать payload. Проверка декодирования
# обязательна до копирования архива в образ службы.
set -eu
[ "$#" -eq 1 ] && [ -d "$1" ] || {
  echo "Использование: $0 WASM_ARCHIVE" >&2
  exit 2
}
for tool in brotli gzip cmp chmod; do
  command -v "$tool" >/dev/null 2>&1 || {
    echo "Не найден обязательный инструмент сжатия: $tool" >&2
    exit 1
  }
done
find "$1" -type f \( -name '*.wasm' -o -name '*.json' \) -exec sh -ec '
  check=$(mktemp)
  trap '\''rm -f "$check"'\'' 0
  for file do
    gzip -n -9 -c "$file" > "$file.gz"
    brotli -f -q 11 -o "$file.br" "$file"
    gzip -d -c "$file.gz" > "$check"
    cmp "$file" "$check"
    brotli -d -c "$file.br" > "$check"
    cmp "$file" "$check"
  done
' sh {} +

# Архив в образе публичный: службе нужны чтение файлов и проход по каталогам.
# Права резервной копии не переносятся за пределы стадии подготовки.
find "$1" -type d -exec chmod 0755 {} +
find "$1" -type f -exec chmod 0644 {} +
