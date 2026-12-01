# TAKT-773 — личные палитры IntelliJ и RustRover

1 декабря 2026. Takt IntelliJ **0.8.0**. Собственное дерево
`/Users/pastor/.codex/worktrees/a36b/Takt`, ветка `codex/takt-773`,
исходная v2 `006894a5df44f9b2f0eff7b42a286b0b4987fb9b`.
Включена отдельная зависимость TAKT-771 до `3e528d60088a7a719cc21ca722df7642cf16dbb7`.
Собственная реализация ограничена плагином IntelliJ, его тестами и документацией.

## Поведение

Tools → **Takt Syntax Colors** предлагает A «Чертёжная», B «Графитовая»
и C «Медная». По умолчанию C; неизвестное и отсутствующее значение дают C.
Apply/OK сохраняют выбор, Cancel его отбрасывает, Revert возвращает
сохранённый выбор. Хранилище `takt-palette.xml` — application service
с `RoamingType.DISABLED`, общее для проектов конкретного профиля IDE.
Синхронизации с web и проектных настроек нет.

Светлая/тёмная часть выбирается по фону активной схемы редактора,
а не по оформлению окон. `TAKT_*` получают динамические defaults;
продукт не вызывает `setGlobalScheme`/`setAttributes` и не меняет тему
или ключи других языков. Ручные атрибуты в Editor → Color Scheme → Takt
имеют приоритет при смене палитры. Изменяемый выбор хранится только
в application service; объект загрузчика asset не хранит общий выбор.

Цвета загружаются из общего `editor/syntax-palettes.json`: Gradle копирует
его в JAR как `takt/syntax-palettes.json`. Измерительный JSON не нужен
при работе. Историческая рекомендация A из note не показывается в Settings.
Версия только плагина повышена 0.7.0 → 0.8.0; версии языка и пакета не менялись.

Провайдер понимает `parameter`, `variable+readonly`, `variable+port`
и направления input/output/inout. Port приоритетнее readonly; направление
не задаёт отдельный цвет. Порт имеет пунктирное подчёркивание,
enumMember — цвет constant, declaration цвет не меняет. Старые десять
видов и неизвестные modifiers поддержаны; неизвестный type возвращает null.
Отдельные дескрипторы позволяют переопределить параметр, константу и порт.

Лексический слой сохраняет имена нейтральными, не угадывает роли по регистру
или знакомому имени. Двоеточие и разделители нейтральны, точка — operator.
Без LSP4IJ остаётся лексическая подсветка; это прямо указано в Settings.
Полной семантикой этот режим не объявляется.

## RED/GREEN и сборка

Применён ECC tdd-workflow. Требования взяты из постановки TAKT-773,
отдельного планового файла не было. Рабочие проверки выполнялись из
`extensions/intellij-takt` с окружением:

```sh
JAVA_HOME=/opt/homebrew/opt/openjdk@25/libexec/openjdk.jdk/Contents/Home
GRADLE_USER_HOME=/private/tmp/takt-773-gradle
```

Собственный Gradle home создан клонированием проверенного кэша. В нём
init script использует foojay 1.0.0; toolchain JDK 21 взят из существующей
IC-2024.2.5, auto-download выключен, max workers 2. Продуктовый build
ради обхода foojay/Gradle не менялся; системная Java не менялась.

| Гарантия | Команда и результат | Доказательство |
|---|---|---|
| C/unknown, XML, независимые экземпляры | `./gradlew test --tests org.takt.intellij.TaktPaletteSettingsTest --offline --no-configuration-cache`: RED 1, GREEN 0 | [RED](takt-773/settings-red.log), [GREEN](takt-773/settings-green.log); checkpoints `30b9695` → `31d4dd4` |
| Apply/Reset/Cancel, defaults/override, modifiers | `./gradlew test --tests org.takt.intellij.TaktPaletteTest --tests org.takt.intellij.TaktPaletteSettingsTest --offline --no-configuration-cache`: RED 1, GREEN 0 | [RED](takt-773/palette-red.log), [GREEN](takt-773/palette-green.log); `c294dc5` → `585f62b` |
| Нейтральное двоеточие | `./gradlew test --tests org.takt.intellij.TaktSyntaxHighlighterTest --offline --no-configuration-cache`: RED 1; затем весь набор GREEN | [RED](takt-773/colon-red.log), [GREEN](takt-773/plugin-build.log); RED checkpoint `5bd0bc7` |
| Весь плагин и архив | `./gradlew test buildPlugin --offline --no-configuration-cache`: 0; **117 tests, 0 failed, 0 skipped** | [Журнал](takt-773/plugin-build.log), [сводка](takt-773/verification.json) |
| Покрытие | `./gradlew --init-script /private/tmp/takt-773-coverage.gradle test jacocoTestReport --offline --no-configuration-cache`: 0 | [Init](takt-773/coverage.gradle), [журнал](takt-773/coverage.log), [метрики](takt-773/coverage.json) |
| Канонические цвета | `python3 scripts/check-syntax-palettes.py`: 0; 72 контраста ≥ 4.881:1 | Скрипт зависимости TAKT-771 |

JaCoCo 0.8.13: затронутые классы палитры/провайдера/подсветки/страницы
имеют **150/160 строк, 93.75%**, **92/110 ветвей, 83.64%**.
Непокрытая часть включает защитные ветви жизненного цикла и служебные
конструкторы companion. Это метрика выбранных классов, не всего репозитория.
Первый coverage init не дождался регистрации Java tasks, второй не учитывал
классы без CodeSource из загрузчика IDE; исправлен только временный init.

Первый запуск Gradle в sandbox не смог создать socket; после разрешённого
запуска вне sandbox RED воспроизведён по отсутствующему классу.
В раннем buildPlugin был найден вызов сервиса из `<clinit>` при хешировании
динамического цвета. Identity hash/equals сделали flyweight стабильным
без чтения сервиса. Повторная сборка и итоговые IDE logs не содержат
ошибок этого пути. Успех ранней сборки не был принят за достаточный результат.

## Настоящие профили IDE

Использован отдельный [тестовый плагин и пускатель](../../extensions/intellij-takt/palette-scenario/README.md).
Он не входит в продукт. Config/system/plugins/log/project созданы заново,
пользовательские настройки и проекты не копировались.

| IDE | Собственный root | Первый запуск | Новый процесс |
|---|---|---|---|
| IDEA 2026.3.0.1 / IU-263.7307.353 | `/private/tmp/takt-773-idea-5` | PID 3521, exit-code 0 | PID 3796, exit-code 0, B сохранена |
| RustRover 2026.3.1.1 / RR-263.7307.349 | `/private/tmp/takt-773-rr-2` | PID 3536, exit-code 0 | PID 3801, exit-code 0, B сохранена |

Оба — оконные приложения, не headless/unit fixture. Установлен только в эти
профили LSP4IJ 0.20.1 из официального настроенного Gradle registry.
LSP собран здесь из включённой зависимости:

```sh
CARGO_TARGET_DIR=/private/tmp/takt-773-cargo cargo build \
  -p takt-lang --features lsp --bin takt-lsp --locked --offline
```

Код 0; [журнал](takt-773/lsp-build.log). Это свежая реализация TAKT-771
с прежней строкой версии 0.65.0, не установленный старый LSP. Переданный
временный бинарник исходного worktree уже отсутствовал; он не использовался
в успешных прогонах. Новая package/WASM версия нужна отдельно до выкатки.

LSP4IJ реально подключил этот процесс, открыл собственный `roles.takt`
и вернул **77 токенов**, parameter=10 и modifiers
declaration/readonly/port/input/output/inout. Провайдер обработал payload;
дополнительно дождались **автоматических highlighters реального редактора**,
включая TAKT_PORT/PARAMETER/CONSTANT/TYPE. Их не подставляли тестовым markup.
См. [IDEA события](takt-773/idea/events-first.txt),
[RustRover события](takt-773/rustrover/events-first.txt),
[payload](takt-773/idea/real-lsp.json),
[ключи редактора](takt-773/idea/rendered-keys.txt).

Затем native Settings проверены через свои Swing-компоненты: изменение
до Apply не сохраняется, Cancel оставляет C, Apply/OK сохраняют A,
все A/B/C работают в Default/Darcula, явный красный цвет остаётся красным,
чужой общий KEYWORD не меняется. Тестовая смена общей схемы выполняется
только внутри этих профилей и восстанавливает исходную схему.
**264 фактических RGB по ролям** двух IDE совпали с asset:
[IDEA RGB](takt-773/idea/colors.json), [RustRover RGB](takt-773/rustrover/colors.json).
Два новых процесса подтвердили B:
[IDEA](takt-773/idea/events-restart.txt), [RustRover](takt-773/rustrover/events-restart.txt).

Отдельный native Revert-прогон IDEA PID 5872 завершился 0: несохранённая
A вернулась к B через настоящий `com.intellij.ui.components.ActionLink`,
затем Apply/OK сохранили C. [События](takt-773/idea/events-inspect.txt).
Хранение default C может удалять пустой XML; отсутствие файла корректно.

CUA отдельно наблюдал страницу и выбор A → Cancel в собственном профиле.
Его AX-выбор не запускал проверку активности native Settings, поэтому
Revert проверен оконным тестовым плагином с тем же уведомлением активности,
что принято в существующем ide-scenario. Пользовательские клавиатурные жесты,
Cmd+B и Takt Scheme не заявляются проверенными.

Ранние драйверы отдельно остановились на отсутствующем временном LSP,
неуведомлённом Apply и потере selected editor после Settings в RustRover.
Исправлены только их пути/ожидание/сохранённый editor handle. Снимки до
окончания `Analyzing…` не приняты за семантическое доказательство.

## Где посмотреть

PNG получены отрисовкой настоящего editor component после появления
семантических highlighters; это не статические макеты. Сохранены 12 файлов.
Просмотрены все шесть сочетаний IDEA и C dark RustRover: роли читаются,
порты подчёркнуты, пример помещается целиком. Исходные фоны IDE сохранены.

| Палитра | IDEA светлая | IDEA тёмная | RustRover светлая | RustRover тёмная |
|---|---|---|---|---|
| A | [PNG](takt-773/idea/a-light.png) | [PNG](takt-773/idea/a-dark.png) | [PNG](takt-773/rustrover/a-light.png) | [PNG](takt-773/rustrover/a-dark.png) |
| B | [PNG](takt-773/idea/b-light.png) | [PNG](takt-773/idea/b-dark.png) | [PNG](takt-773/rustrover/b-light.png) | [PNG](takt-773/rustrover/b-dark.png) |
| C | [PNG](takt-773/idea/c-light.png) | [PNG](takt-773/idea/c-dark.png) | [PNG](takt-773/rustrover/c-light.png) | [PNG](takt-773/rustrover/c-dark.png) |

## Упаковка и ограничения

`extensions/intellij-takt/build/distributions/intellij-takt-0.8.0.zip`:
SHA256 `d213aa60d48bb08ca5a5242541054fc3dc0a52e27b4110964fc351629087fec5`.
Asset в JAR побайтово равен каноническому, SHA256
`e8717bf1ac21f7c7148aaa9f39634a72b0098890169124e55d722096916d0013`.
Проверены descriptor version 0.8.0 и отсутствие scenario-классов в JAR.
Неиспользуемые старые XML-схемы удалены; окончательный `buildPlugin`
после очистки ресурсов завершился 0: [журнал](takt-773/packaging-final.log).
[SHA256 доказательств](takt-773/SHA256SUMS).

Повторяемая сверка сохранённых результатов выполнена с кодом 0:

```sh
python3 extensions/intellij-takt/palette-scenario/check_evidence.py \
  --evidence docs/measurements/takt-773 \
  --plugin-zip extensions/intellij-takt/build/distributions/intellij-takt-0.8.0.zip
```

Она проверяет 264 RGB, lifecycle/перезапуски/native Reset, ZIP/JAR и все
хеши доказательств. `py_compile` обоих Python-пускателей и проверка стиля
пяти изменённых Markdown-файлов прошли; `git diff --check` вернул 0.

Полный precheck, make check, стенд, SSH, Docker, БД и выкатка не выполнялись.
Пользовательский плагин не установлен, пользовательские IDE не выбирались
и не закрывались. JCEF/definition не исправлялись; совместимость за пределами
проверенных 242 тестовой платформы и 263 оконных IDE не заявляется.
Merge/push main/v2 не выполнялись. Только локальная ветка и ready.
Автоматическая проверка отклонила сообщение координатору из-за отсутствия
признанного прямого разрешения на межчатовую переписку; обхода не было.
Координатор получает результат через final/wait_threads.
