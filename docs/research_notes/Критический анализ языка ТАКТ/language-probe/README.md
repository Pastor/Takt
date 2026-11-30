# Воспроизведение временной семантики ST и SV

Из корня репозитория:

```sh
python3 "docs/research_notes/Критический анализ языка ТАКТ/language-probe/probe.py"
CARGO_TARGET_DIR=target/precheck cargo test --offline --locked --all-features -p takt-sim --test conformance time_implementation -- --nocapture
```

Скрипт собирает текущий taktc, генерирует ST/SV двух штатных fixtures, компилирует и исполняет по 20 тактов. Исходные fixtures: `takt-sim/tests/data/eval/time_in_implementation.takt` и `every_in_implementation.takt`. Требуются cc, Verilator, MatIEC в `$IEC2C_PREFIX` (по умолчанию `~/.local`), зависимости cargo уже должны быть в кеше. Место запуска не влияет на определение корня repo. Verilator собирается в отдельном `/private/tmp/takt733-*`, потому что GNU Make не поддерживает пробелы в каталоге сборки; артефакты сборки удаляются после успешного исполнения.

Последний проверенный запуск сохранённого скрипта: текущий HEAD 9765c774, exit 0, все генераторы и внешние инструменты exit 0. Колонки trace.txt: номер такта, h/t, o. В SV после числовых строк добавлен служебный отчёт Verilator.

Exit 0 скрипта означает успешное проведение эксперимента, а не совпадение семантики. Эталон C/Rust: after — h=1 на2, h=2 на7, o=3 на8; every — t=1/2/3/4 на4/6/8/10, o=3 на11. Фактические ST/SV расхождения описаны в ../language.md.
