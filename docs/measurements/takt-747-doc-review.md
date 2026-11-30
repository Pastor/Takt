# Редактура интеграционного отчёта

Дата: 30 ноября 2026. Задача: `TAKT-747`, aNaL `2023`.
Модель: `gpt-6.2`. Worktree: `/Users/pastor/.codex/worktrees/a0d5/Takt`.
Ветка: `codex/takt-747-doc-review`, исходный коммит:
`b64bb7f1c408db9de2deb6b368a5f88ad6ba09e8`.
Включена свежая `v2 d8f6f7f9`; конфликт журнала разрешён сохранением обеих
записей. Прежняя служебная запись координатора уже исправлена в этой базе.

## Изменения

Пять замечаний D2 воспроизводятся штатным анализатором на исходных
версиях `docs/PROTOCOL.md` и
[интеграционного отчёта](takt-747-integration.md).
В журнале использовано «Профильные проверки пройдены»; в отчёте —
«строгих проверок», «проверки веб-клиента», «проверки WASM» и
«проверка веб-клиента завершилась». Команды, результаты и числа сохранены.
Добавлены эта запись и ссылки в контексте и журнале.

## Проверки

Все команды выполнялись из корня текущего worktree.

| Команда | Код | Результат |
| --- | --- | --- |
| `python3 scripts/check-docs-style.py` до правки | 1 | Ровно 5 D2 и 30 прежних D3 |
| `scripts/test-check-docs-style.sh` | 0 | Все 9 контрольных проб |
| `python3 scripts/check-docs-style.py` после правки | 1 | Только 30 прежних D3 исследовательских материалов; D2 нет |
| `python3 scripts/check-links.py` | 0 | Относительные ссылки исправны |
| `git diff --check d8f6f7f9` | 0 | Ошибок пробелов нет |
| Проверка ниже через импорт штатного анализатора | 0 | Регрессия 5 D2; реальные изменённые документы без замечаний, прежние 30 D3 неизменны |

Для выборки используется явная база `d8f6f7f9` и добавляются ещё не учтённые
Git файлы. Анализируются текущие байты файлов, поэтому staging не скрывает
изменения. Область документов совпадает с `ROOTS` штатной проверки.
Первый диагностический запуск импортированной проверки захватил также
`web/design/BOOK.md` вне `ROOTS` и завершился кодом 1 на его старых
формулировках. Выборка приведена к области штатного анализатора;
сам анализатор и эталон не менялись.

Воспроизведение проверки из корня репозитория:

```sh
python3 - <<'PY'
import importlib.util
from pathlib import Path
import subprocess
import tempfile
spec = importlib.util.spec_from_file_location('docs_style', 'scripts/check-docs-style.py')
style = importlib.util.module_from_spec(spec)
spec.loader.exec_module(style)
original = 'b64bb7f1c408db9de2deb6b368a5f88ad6ba09e8'
paths = ['docs/PROTOCOL.md', 'docs/measurements/takt-747-integration.md']
before = []
for rel in paths:
    text = subprocess.check_output(['git', 'show', f'{original}:{rel}'], text=True)
    with tempfile.NamedTemporaryFile(mode='w+', suffix='.md') as tmp:
        tmp.write(text)
        tmp.flush()
        before.extend(style.check(Path(tmp.name), rel))
    assert style.SPAN.findall(text) == style.SPAN.findall(Path(rel).read_text())[:len(style.SPAN.findall(text))]
assert len(before) == 5 and all(x.startswith('D2 ') for x in before), before
print('Regression: 5 D2 in original documents; original commands preserved')
changed = subprocess.check_output(['git', 'diff', '--name-only', 'd8f6f7f9'], text=True).splitlines()
changed += subprocess.check_output(['git', 'ls-files', '--others', '--exclude-standard'], text=True).splitlines()
paths = sorted({p for p in changed if Path(p).suffix in style.SUFFIXES and any(p == r or p.startswith(r + '/') for r in style.ROOTS)})
findings = [f for p in paths for f in style.check(Path(p), p)]
assert not findings, findings
print(f'Current changed documents: {len(paths)}, findings: 0')
result = subprocess.run(['python3', 'scripts/check-docs-style.py'], capture_output=True, text=True)
findings = [s.strip() for s in result.stderr.splitlines() if s.startswith('  D')]
assert result.returncode == 1 and len(findings) == 30
assert all(s.startswith('D3 docs/reports/') or s.startswith('D3 docs/research_notes/') for s in findings)
assert not subprocess.check_output(['git', 'diff', 'd8f6f7f9', '--', 'docs/reports', 'docs/research_notes'])
print('Full style: exit 1, exactly 30 unchanged D3; D2: 0')
PY
```

## Границы

Изменения этой сессии относительно объединённых родителей — только
документация. Rust, WASM, браузер и полный клиент не запускались повторно:
координатор уже независимо проверил настоящий UI/Worker/WASM на 1440/375,
184/184 клиентских теста и native observation. Это сведения координатора,
а не новые результаты данной сессии.
Проверки, эталон и семантика сохранены. Полная проверка стиля остаётся
с кодом 1 из-за прежних 30 D3; здесь они не исправляются.
Слияние в общие ветки, отправка и выкатка не выполнялись.
Для проверки редактуры смотреть дифф журнала и интеграционного отчёта,
затем повторить команды выше. Функциональная приёмка описана в
[интеграционном отчёте](takt-747-integration.md).
