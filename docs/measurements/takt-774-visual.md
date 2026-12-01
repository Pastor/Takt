# TAKT-774 — продолжение визуальной проверки Zed

1 декабря 2026, исполнитель gpt-6.2. Свой новый worktree
`/Users/pastor/.codex/worktrees/9e04/Takt`, ветка `codex/takt-774-visual`
от точного `b2a4b126cb0bfedefd4e129bdea35f88c7aa87bd`.
Прочитаны AGENTS/RTK, aNaL R80/R84/S45 и task2050; задача уже work,
повторный take не выполнялся. Исходный [handoff](takt-774-zed-syntax-palettes.md)
сохраняет ранние доказательства и ограничения. Этот отчёт их дополняет.

## Исправления независимого ревью

Пользовательские сценарии: повторно применить пресеты после смены имён общей
темы, сохранив личные настройки; упаковать свежий компонент при любом Cargo target-dir.

- RED `3a4f128`: `python3 -m unittest discover -s extensions/zed-takt/tests`,
  exit 1, три падения: конфликт собственного старого preset при новых темах;
  `stale != fresh-component` для абсолютного и относительного target-dir.
- GREEN `764325b7`: та же команда, exit 0, 8 методов тестов, включая оба subtest.
  `canonical_profile` допускает только полное совпадение base/user, формы,
  двух непустых имён и всех канонических цветов именно соответствующей палитры.
  Дополнительные поля и личные изменения цвета не перезаписываются.
  Новые имена обновляют только канонические profiles; старые theme_overrides
  остаются. Сохраняются theme, пользовательские rules, Rust и стандартный syntax.
  Повторный запуск байтово идемпотентен; конфликт отказывает до записи.
- Упаковщик читает `compiler-artifact` из `cargo build --message-format=json`
  и требует ровно один существующий cdylib `zed_takt` WASM. Не угадывает target-dir
  и не обращается к старому default-артефакту. Test-double Cargo проверяет именно
  выбор между свежим и намеренно оставленным старым компонентом.

Настоящая сборка с `--locked` сначала дала exit 101: в новом дереве не было
игнорируемого локального lock расширения. Скопирован без изменений прежний
локальный lock из собственного handoff-дерева 6a9d; tracked lock не менялся.

```sh
CARGO_BUILD_JOBS=2 CARGO_NET_OFFLINE=true \
CARGO_TARGET_DIR=/private/tmp/takt774-visual/cargo-target \
extensions/zed-takt/scripts/package.sh /private/tmp/takt774-visual/package-fixed
```

Exit 0, release WASI2, 18.92 s. Повтор с относительным target
`../../../../../../../../private/tmp/takt774-visual/cargo-target` (от каталога
расширения) и новым output `package-relative` — exit 0, 0.15 s.
Одна ранняя команда с ошибкой на один `../` дала exit101 и исправлена вычислением
`os.path.relpath`, не изменением permissions.
SHA256 обеих упакованных extension.wasm и настоящего Cargo-артефакта совпадают:
`a4590edfde1d55ce9eb3c4da7d68acb238aa3f1483a671aa62f40b13efedff1c`.
`bash -n extensions/zed-takt/scripts/package.sh` и diff-check — exit0.
Python trace реального CLI с записью собственного JSONC: 131 executable line,
85.5%; идемпотентный smoke — 74.0%. Это покрытие конкретных CLI-smoke, не
суммарное покрытие дочерних процессов unittest.

## Изолированная адресация и снимки

Копия `/Applications/Zed.app` размещена исключительно в
`/private/tmp/takt774-visual/Takt774Visual.app`. Только в копии изменены
Info.plist: имя и bundle ID `dev.takt.takt774.visual`, удалена регистрация URL
scheme; только копия подписана ad-hoc. Оригинал приложения не изменялся.
Собственные config/data/cache/home и LSP proxy находятся под тем же tmp-корнем.
`ZED_STATELESS=1`, `--user-data-dir`, XDG-пути и CFFIXED_USER_HOME заданы явно.
[sandbox.sb](takt-774-visual/sandbox.sb) запрещает сеть, securityd и запись вне
собственного tmp и системного временного каталога.
Первый запуск в файловой песочнице дал `sandbox_apply: Operation not permitted`;
разрешённый запуск через escalation с тем же дополнительным sandbox прошёл.
Auto-review отказов не было. CUA по уникальному bundle ID после старта выбрал
именно Takt774Visual с URL своих файлов. Первый поиск до успешного старта дал
Invalid app, попытка getApp по пути — timeoutReached; пользовательский Zed не выбирался.

`Raise`, Window/Fill, makeKeyAndOrderFront и Zoom сохраняли перспективную миниатюру.
View → Enter Full Screen дал читаемые снимки 3600×2260. В fullscreen снимок иногда
устаревает после смены вкладки; выход/повторный вход обновил реальный кадр.
Никакой shell/AppleScript/AX-автоматизации не использовалось, только CUA.

| Наблюдение | Доказательство |
|---|---|
| Rust в общей One Dark, стандартные фиолетовые keyword и голубые типы; без медного Takt keyword | [Снимок](takt-774-visual/rust-c-dark.jpg) |
| C/dark: медные keyword, лиловые типы, жирные модель/состояния, голубые подчёркнутые порты, отдельные parameter/constant | [Снимок](takt-774-visual/takt-c-dark.jpg) |
| B/light: синие keyword, зелёные подчёркнутые порты, отдельные constants, светлый фон One Light | [Снимок](takt-774-visual/takt-b-light.jpg) |
| A/dark + личное global keyword rule `#ff00ff`: keyword малиновые, прочие роли A остаются | [Снимок](takt-774-visual/takt-a-dark-override.jpg) |
| Финальный пакет и предоставленный свежий LSP coordinator 0.66: C/dark, `always` теперь также keyword | [Снимок](takt-774-visual/takt-c-dark-lsp066.jpg) |

Последний запуск использует предоставленный бинарник
`/Users/pastor/sync/repositories/github/Pastor/Takt/target/coordinator/debug/takt-lsp`
из v2 `3fa88e7f` (происхождение сообщено координатором, файл только прочитан/запущен).
[evidence.json](takt-774-visual/evidence.json) сохраняет фактические SHA и последний
ответ на запрос native Zed: 80 tokens. Прежние случаи использовали свой LSP771.
Rust-analyzer первоначально попытался найти workspace для отдельного контрольного
.rs, ожидаемо не нашёл Cargo.toml; последующие запуски отключают только этот LSP
в своём профиле. Установленный LSP/IDE/настройки пользователя не затронуты.

## Ограничение проверки временного selector

Визуальный preview штатного settings profile selector не доказан.
Go → Command Palette открывается через native menu, но AX показывает только
window и menu bar, без поля и результатов. Координатный click по собственному
fullscreen-окну вернул `noWindowsAvailable`. Ввод и клавиши в IDE запрещает
применённый computer-use SKILL.md (tier click); обхода через shell нет.
Постоянный выбор palettes.py и его повторные native старты подтверждены;
штатный selector остаётся временным preview, его persistence не заявляется.
Координатор после сверки task2050 и ответа владельца явно подтвердил: обязательный
согласованный путь — постоянный palettes.py; preview-selector не носитель persistence
и его click-path не является обязательным критерием сдачи. Профили поставляются
по штатной схеме, но ручной click-path выбора не подтверждён инструментом проверки.
Это явно отражено в README. Ready разрешён для доказанного согласованного объёма.
Два изолированных профиля и пять перезапусков доказаны прежним handoff; этот проход
добавляет реальные кадры цветов, приоритет override и адресацию своей копии.

Полные precheck/make check, стенд, SSH, Docker, БД, merge/push и выкатка отсутствуют.

Собственная последняя process group10219 завершена SIGTERM; `ps` не находит
своих Takt774Visual. [Проверка остановки](takt-774-visual/stopped.json).
Прежние группы5165/8511/9750 завершались runner перед следующим запуском.
