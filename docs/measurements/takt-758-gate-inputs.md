# TAKT-758: вход проверки матрицы

30 ноября 2026. База `5459810e`, ветка `codex/takt-758`.

## Воспроизведение

`python3 scripts/check-gate-inputs.py` на базе: код 1,
G1 для `check-target-capabilities.py`.
После добавления отрицательных проб до исправления:
`python3 scripts/check-target-capabilities.py --self-test` — код 1,
проба отсутствующего реестра получила traceback вместо отказа границы.
Коммит RED: `da29192`.

## Исправление и гарантии

`read_registry` проверяет существование файла, непустой текст,
разобранный JSON-объект. `validate` проверяет непустые списки строк
и целей до обращения к исходникам, публикациям и CLI. Все границы
используют общий `require_input`. `--root` теперь выбирает также реестр,
поэтому отсутствующий файл не подменяется реестром текущего checkout.

Самопроверка создаёт временное дерево и запускает настоящий скрипт.
Девять повреждений: нет файла, пустой файл, повреждённый JSON, `{}`,
`[]`, пустые rows, отсутствующие rows, пустые targets, отсутствующие
targets. Каждое проверяется без флагов, с `--write`, `--self-test`
и `--probe` несуществующего CLI. Ожидается код 1 и сообщение
«не достиг границы»; README не должен создаваться. Всего 36 проб.
Прежние пробы полноты целей, диагностик, свидетельств и публикаций
сохранены; штатный корпус принимается.

## Проверки

- `python3 scripts/check-target-capabilities.py --self-test` — код 0.
- `python3 scripts/check-target-capabilities.py` — код 0.
- `python3 scripts/check-target-capabilities.py --root .` — код 0.
- `python3 scripts/check-gate-inputs.py` — код 0.
- `python3 scripts/check-gate-inputs.py --self-test` — код 0.
- `bash scripts/test-check-gate-inputs.sh` — код 0.
- `bash scripts/test-gatelib.sh` — код 0.
- `python3 scripts/check-comments.py` — код 0.
- `python3 scripts/check-docs-style.py` — код 0.
- `python3 scripts/check-links.py` — код 0.
- `git diff --check` — код 0 после удаления лишней пустой строки в конце PROTOCOL (первый прогон: 2).

## Границы работы

Матрица, свидетельства, baseline, исключения и компилятор не менялись.
Полный precheck, `make check`, сборки и стенд не запускались.
Слияний и push нет. CLI-примеры не исполнялись: семантика не менялась.
Модуль coverage в доступном Python отсутствует; процент покрытия
не заявляется. Проверены реальные отказы через subprocess.
