#!/usr/bin/env bash
# Самостоятельный прогон SV через штатный компилятор, без compare-scenario.
set -euo pipefail
root="$(cd "$(dirname "$0")" && pwd)"
out="${1:?Укажите новый каталог вывода}"
mkdir "$out"
out="$(cd "$out" && pwd)"
"${TAKTC:-taktc}" compile "$root/scenario.takt" --target "${TARGET:-sv}" --tick-hz 1000 -o "$out"
cp "$root/tb.sv" "$out/tb.sv"
cd "$out"
MAKEFLAGS=-j2 "${VERILATOR:-verilator}" --binary -j 2 --timing --assert -Wno-fatal --top-module tb scenario.sv tb.sv -o driver > build.log 2>&1
./obj_dir/driver
