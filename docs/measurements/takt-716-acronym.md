# TAKT-716: расшифровка Takt

Дата: 30 ноября 2026. Модель исполнителя: `gpt-6`.
Постановка: aNaL project `22`, дело `1972`, комментарий исполнителя;
явный выбор владельца передан координатором в поручении.

Рабочее дерево: `/Users/pastor/.codex/worktrees/fb59/Takt`.
Ветка: `codex/takt-716`. База: `ec85d28876b304f5e55d5b9241d45a410a43aaa0` из `v2`.

## Результат

Актуальная расшифровка — Typed Automata Kernel and Toolchain.
Заменены семь вхождений в README, `book/src/title.typ`,
`book/src/template.typ`, README IntelliJ-плагина, `plugin.xml` (английский
и русский тексты) и комментарии `TaktLanguage.kt`.
Исторические записи CHANGES и протокола не редактировались.
Название `Takt/ТАКТ`, идентификаторы, CLI, синтаксис и версии языка сохранены.
Rust и поведение компилятора не менялись; R80/S45 прочитаны, предмет этой
правки — только документация. Исполняемые тесты ядра не требуются.

## Воспроизводимая регрессия

Сохранить следующий фрагмент как `/tmp/takt-716-regression.py` и запустить
из корня репозитория. Это проверка согласованного выбора во всех шести
актуальных источниках; не постоянная проверка продукта.

```python
import subprocess, sys
from pathlib import Path
files = ['README.md', 'book/src/title.typ', 'book/src/template.typ', 'extensions/intellij-takt/README.md', 'extensions/intellij-takt/src/main/resources/META-INF/plugin.xml', 'extensions/intellij-takt/src/main/kotlin/org/takt/intellij/TaktLanguage.kt']
failed = []
for name in files:
    data = subprocess.check_output(['git', 'show', f'{sys.argv[1]}:{name}'], text=True) if len(sys.argv)>1 else Path(name).read_text()
    if 'Typed Automata Kernel and Toolchain' not in data or 'Known Timing' in data:
        failed.append(name)
print('FAIL: ' + ', '.join(failed) if failed else 'PASS: все 6 актуальных источников')
sys.exit(bool(failed))
```

- `python3 /tmp/takt-716-regression.py ec85d288` — код 1,
  прежняя расшифровка найдена во всех шести файлах.
- `python3 /tmp/takt-716-regression.py` — код 0, все шесть источников согласованы.

Поиск по всему дереву, включая скрытые исходники, выполнен командой:

```sh
rg -n -i 'known[ ,/_-]*(tim|takt)|typed[ ,/_-]*automata' --hidden --glob '!.git' --glob '!target/**' --glob '!book/book/**'
```

До правки код 0: семь актуальных вхождений и три исторические записи
в CHANGES. После замены код 0: прежняя расшифровка остаётся только
в этих исторических записях; варианты Known Timed и Typed/Automata
в живых источниках также проверены этим выражением.

## Проверки

Команды ниже выполнены из корня worktree; каждая завершилась кодом 0:

```sh
python3 scripts/check-links.py --self-test
python3 scripts/check-links.py
python3 scripts/check-book-glyphs.py --self-test
python3 scripts/check-book-glyphs.py
bash scripts/test-check-docs-style.sh
make -C book pdf
typst compile --features html --format html --root book book/src/main.typ /tmp/takt-716-book.html
python3 scripts/build-web-help.py /tmp/takt-716-book.html /tmp/takt-716-help.html
pdfinfo book/book/pdf/takt-language.pdf
pdftoppm -f 3 -singlefile -scale-to 1200 -png book/book/pdf/takt-language.pdf /tmp/takt-716-title-content
```

PDF собран Typst `0.15.1`, 191 страница. Поле Subject содержит новую
расшифровку. Титульный текст (страница 3 файла, печатный номер 2)
просмотрен на PNG: фраза помещается, наложений и обрезаний нет.
Онлайн-справка собрана штатным конвейером из `scripts/build-web.sh`:
426 заголовков, 1144 КиБ. Предупреждения Typst об экспериментальном
HTML и игнорируемой печатной вёрстке не препятствуют сборке.
В полном HTML и конечном фрагменте подтверждена новая расшифровка,
прежняя отсутствует. В XML подтверждены обе локализации описания,
сохранены `id=org.takt.intellij` и `name=Takt`.

Проверка метаданных и HTML выполнена следующим фрагментом, код 0:

```python
from pathlib import Path
import re, html, subprocess, xml.etree.ElementTree as ET
expected = 'Typed Automata Kernel and Toolchain'
for file in ['/tmp/takt-716-book.html', '/tmp/takt-716-help.html']:
    text = html.unescape(re.sub('<[^>]*>', '', Path(file).read_text()))
    assert expected in text and 'Known Timing' not in text, file
info = subprocess.check_output(['pdfinfo', 'book/book/pdf/takt-language.pdf'], text=True)
assert expected in info and 'Known Timing' not in info
root = ET.parse('extensions/intellij-takt/src/main/resources/META-INF/plugin.xml').getroot()
assert root.findtext('id') == 'org.takt.intellij'
assert root.findtext('name') == 'Takt'
assert root.findtext('description').count(expected) == 2
```

## Стиль и ограничения

`python3 scripts/check-docs-style.py` до и после изменений — код 1:
30 прежних D3 в `docs/reports/Критический анализ языка ТАКТ.md` и
`docs/research_notes/Критический анализ языка ТАКТ/`.
Сравнение полных выводов до и после — код 0, новых нарушений нет.
Проверка выполнялась в штатной области `ROOTS`, без расширения на весь
репозиторий и без изменения эталона. Самопроверка стиля проходит.

Стенд не использовался, `make check` не запускался. Сборка IntelliJ-плагина
не выполнялась: изменены только описательная CDATA и комментарий.
Полный precheck с тестами ядра не запускался для точечной правки прозы;
выполнены применимые проверки ссылок, шрифтов, стиля и сборки книги.
Слияния в общие ветки, push и выкатки не было.

## Передача

Координатору: проверить дифф шести источников и новых записей документации,
повторить регрессию и команды выше, затем включать результат по своему
процессу. На выкатке проверить обновлённую справку и свойства PDF.
Текущее поручение заканчивается переходом в ready и локальным коммитом.
