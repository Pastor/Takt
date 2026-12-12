#!/bin/sh
# Компиляция и симуляция самостоятельных файлов книги.
# Библиотеки проверяются через достижимые исполняемые примеры; общий список
# строится после разбора исходников, без исключений по имени или диагностике.
# BE_ROOT позволяет контрольным пробам проверять отдельное дерево.
set -eu
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
REPO_ROOT="${BE_ROOT:-$(dirname "$SCRIPT_DIR")}"
TAKTC="$("$SCRIPT_DIR/target-dir.sh" --tool taktc "${TAKTC:-}")"
TAKT_SIM="$("$SCRIPT_DIR/target-dir.sh" --tool takt-sim "${TAKT_SIM:-}")"
EXAMPLE_FLAGS="$SCRIPT_DIR/example-flags.sh"
. "$SCRIPT_DIR/gatelib.sh"
BOOK_TICKS="${BOOK_TICKS:-10}"
if [ -d "$REPO_ROOT/book/src" ]; then
  echo "Гейт примеров book/: компиляция и симуляция (правило 27д, фича 0133)..."
  book_failed=0
  book_ok=0
  book_lib=0
  manifest="$(mktemp)"
  trap 'rm -f "$manifest"' EXIT
  python3 "$SCRIPT_DIR/book-example-files.py" "$REPO_ROOT" "$TAKTC" > "$manifest"
  while IFS="$(printf '\t')" read -r kind takt_file; do
    base="$(basename "$takt_file")"
    writer_flags="$(sh "$EXAMPLE_FLAGS" "$takt_file" "$REPO_ROOT")"
    if [ "$kind" = library ]; then
      echo "  $base → библиотечный (импортируется), проверяется импортёром"
      book_lib=$((book_lib + 1))
      continue
    fi
    out_dir="$(mktemp -d)"
    # Контракт частоты: модель с объявлением `clock` требует
    # совпадающий `--tick-hz`, иначе компиляция целью `c` даёт SE-069. Проверка
    # извлекает объявленную частоту и передаёт её явно (и печатает, что передал),
    # чтобы проверка примеров не зависела от угадывания частоты.
    tick_flag=""
    # `|| true`: под `set -euo pipefail` grep без совпадения (файл без `clock`)
    # вернул бы 1 и оборвал предкоммит - здесь отсутствие совпадения штатно.
    clock_lit="$(grep -oE 'clock[[:space:]]+[0-9]+[kMG]?Hz' "$takt_file" | head -1 | sed -E 's/clock[[:space:]]+//' || true)"
    if [ -n "$clock_lit" ]; then
      clock_num="$(printf '%s' "$clock_lit" | sed -E 's/([0-9]+).*/\1/')"
      case "$clock_lit" in
        *kHz) clock_hz=$((clock_num * 1000)) ;;
        *MHz) clock_hz=$((clock_num * 1000000)) ;;
        *GHz) clock_hz=$((clock_num * 1000000000)) ;;
        *) clock_hz=$clock_num ;;
      esac
      tick_flag="--tick-hz=$clock_hz"
      echo "  $base → объявляет $clock_lit, передаю $tick_flag"
    fi
    if ! "$TAKTC" compile "$takt_file" $writer_flags -t c $tick_flag -o "$out_dir" >"$out_dir/gen.log" 2>&1; then
      echo "  $base → НЕ КОМПИЛИРУЕТСЯ:"
      sed 's/^/    /' "$out_dir/gen.log" | head -3
      book_failed=1
      rm -rf "$out_dir"
      continue
    fi
    if ! "$TAKT_SIM" -n "$BOOK_TICKS" "$takt_file" $writer_flags >"$out_dir/sim.log" 2>&1; then
      echo "  $base → СИМУЛЯЦИЯ ОТКАЗАЛА:"
      sed 's/^/    /' "$out_dir/sim.log" | tail -3
      book_failed=1
      rm -rf "$out_dir"
      continue
    fi
    echo "  $base → компилируется и симулируется"
    book_ok=$((book_ok + 1))
    rm -rf "$out_dir"
  done < "$manifest"
  echo "  Примеров book/: $book_ok проверено, $book_lib библиотечных."
  if [ "$book_failed" -ne 0 ]; then
    echo "  Пример документа не проходит проверку — предкоммит провален (правило 27д)."
    exit 1
  fi
  require_input "исполняемые примеры книги" "$book_ok" 1 "book/src" >/dev/null || exit 1
fi
