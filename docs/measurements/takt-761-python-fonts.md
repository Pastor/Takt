# Python для строгой сверки шрифтов

30 ноября 2026. Подготовка выполнена в ветке `codex/takt-761` от
`6abcd3436196ca9a893db7dfe2df1122916431f7`. Код продукта, шрифты,
проверки и их строгость не менялись.

## Выбор окружения

Обычная команда `python3` разрешается через `/opt/homebrew/bin/python3`
в `/opt/homebrew/opt/python@3.15/bin/python3.15`, CPython 3.15.2,
Clang 21.0.0. Повторная проверка фактических импортов показала
fontTools 4.66.1 и отсутствие модуля `brotli`. Первичная проверка
подтвердила наличие fontTools, но его версию не запрашивала.
Исполняемый файл `brotli` в PATH не заменяет Python-модуль.

В протоколе найдена уже подготовленная изолированная среда:
`/Users/pastor/.local/share/takt-verification-tools`.
Она находится вне worktree и останется после его удаления.
Её `pyvenv.cfg`: CPython 3.15.2, uv 0.13.10,
`include-system-site-packages = false`. `sys.prefix` указывает на эту
среду, `sys.base_prefix` — на Homebrew Python 3.15.

Фактический `sys.executable`:
`/Users/pastor/.local/share/takt-verification-tools/bin/python3`.
`bin/python3` ссылается на `python`, тот — на
`/opt/homebrew/opt/python@3.15/bin/python3.15`.
Среда зависит от сохранности этого базового Python.

Полный список дистрибутивов через `importlib.metadata.distributions()`:

```text
brotli==1.2.1
fonttools==4.69.1
```

Оба модуля импортируются из `lib/python3.15/site-packages` этой среды:
`fontTools/__init__.py` и `brotli.py`. Проверка импортов завершилась кодом 0.
`python3 -m pip freeze` в этой среде завершился кодом 1: pip не установлен.
Список получен стандартным `importlib.metadata`; среда не изменялась.
Установка пакетов и сетевые обращения не понадобились.

Команды инвентаризации (каждая с кодом 0, кроме указанного выше pip):

```sh
type -a python3
python3 -c 'import sys,fontTools,importlib.util; print(sys.executable); print(fontTools.__version__); print(importlib.util.find_spec("brotli"))'
cat /Users/pastor/.local/share/takt-verification-tools/pyvenv.cfg
/Users/pastor/.local/share/takt-verification-tools/bin/python3 -c 'import sys,fontTools,brotli; print(sys.executable); print(sys.version); print(fontTools.__version__,fontTools.__file__); print(brotli.__version__,brotli.__file__); print(sys.prefix,sys.base_prefix)'
/Users/pastor/.local/share/takt-verification-tools/bin/python3 -c 'import importlib.metadata as m; print("\n".join(sorted(d.metadata["Name"]+"=="+d.version for d in m.distributions())))'
```

## Команды нового выкатчика

Из корня нового точного кандидата задать PATH перед запуском его ворот:

```sh
export PATH="/Users/pastor/.local/share/takt-verification-tools/bin:$PATH"
python3 -c 'import sys, fontTools, brotli; print(sys.executable); print(sys.version); print(fontTools.__version__, brotli.__version__)'
```

Проверенный результат: указанный `sys.executable`, Python 3.15.2,
fontTools 4.69.1, brotli 1.2.1; код 0. Остальные настройки полных ворот
задаёт новая сессия выкатчика. В этой сессии полный precheck,
`make check` и действия на стенде не выполнялись.

Если среду потребуется создать заново, эквивалентная подготовка через
стандартный venv и официальный PyPI приведена ниже. Эти команды в данной
сессии не выполнялись: пригодная среда уже существует. Они создают только
отдельный каталог; системные пакеты не меняют. Для нового каталога нужен
свой PATH вместо приведённого выше.

```sh
/opt/homebrew/opt/python@3.15/bin/python3.15 -m venv /private/tmp/takt-761-python
/private/tmp/takt-761-python/bin/python3 -m pip install --index-url https://pypi.org/simple 'fonttools==4.69.1' 'brotli==1.2.1'
export PATH="/private/tmp/takt-761-python/bin:$PATH"
```

## Настоящие проверки

Следующие команды выполнены из корня кандидата с PATH существующей среды;
каждая завершилась кодом 0:

```sh
PRECHECK_STRICT=1 python3 scripts/check-scheme-fonts.py --self-test
PRECHECK_STRICT=1 python3 scripts/check-scheme-fonts.py
PRECHECK_STRICT=1 bash scripts/test-check-design.sh
PRECHECK_STRICT=1 python3 scripts/check-design.py
```

Первые две также выполнены с абсолютным путём к Python среды, код 0.
Самопроверка принимает согласованное дерево и обнаруживает изменение
метрики `hmtx` и пропавший файл. Строгая сверка сообщает:

```text
Шрифты чертежа: разобрано 2 — пары шрифтов страницы и чертежа, глифы и метрики совпадают со страницей.
```

Разобраны WOFF2 и TTF для `FiraCode-Regular` и
`GOST2.304-81TypeA-Slanted`; сравниваются `cmap`, `hmtx` и порядок глифов.
Пропуска нет. Смежная проверка дизайна: 647 правил оформления,
8 пар в реестре, 36 контролов; все её мутации G0–G8, G7b/G7c проходят.

Для изменённых документов выполнены анализатор стиля без baseline
(функция `check` для трёх явных путей), штатная самопроверка стиля,
проверка ссылок с её самопроверкой и `git diff --check`; коды 0.

```sh
PRECHECK_STRICT=1 bash scripts/test-check-docs-style.sh
PRECHECK_STRICT=1 python3 scripts/check-links.py --self-test
PRECHECK_STRICT=1 python3 scripts/check-links.py
git diff --check
python3 - <<'PY'
import importlib.util, pathlib
spec = importlib.util.spec_from_file_location('style', 'scripts/check-docs-style.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
paths = ['docs/CONTEXT.md', 'docs/PROTOCOL.md', 'docs/measurements/takt-761-python-fonts.md']
errors = [error for path in paths for error in module.check(pathlib.Path(path), path)]
print(errors or 'Стиль трёх документов: нарушений нет')
raise SystemExit(bool(errors))
PY
```

Первый `git diff --check` вернул 2 из-за лишней пустой строки в конце
добавления к протоколу; строка удалена, повторная проверка прошла.
Итог — готовое локальное окружение для нового полного прогона,
а не подтверждение прохождения остальных ворот или выкатки.
