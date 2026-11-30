# PostgreSQL для кириллического поиска

1 декабря 2026. Ветка `codex/takt-763` от `v2`
`971f6630701159dcbd8b4f686a7b5cb6d1fbdaba`, отдельное дерево `65d0/Takt`.
Подготовка касается только собственной одноразовой локальной базы.

## Причина и точная проба

В исходном `web/server/tests/retention.rs:136–176` модель содержит
`model Верёвкоукладчик {}`, а запрос витрины — `верёвкоукладчик`.
В `web/server/src/showcase.rs` документ строится через
`to_tsvector('russian', ...)`, запрос — через
`websearch_to_tsquery('russian', ...)`, сопоставление — `@@`.
Поэтому проверка только `SHOW server_encoding` недостаточна: нужны
преобразование регистра и реальное сопоставление тех же строк.

По заданию и карточке дела пятый полный прогон использовал
`initdb --no-locale`, получил `SQL_ASCII` и отказ поиска.
Это исходное свидетельство выкатчика; его кластер здесь не открывался,
повторная база с неправильной кодировкой не создавалась.
В собственной базе явно выбраны `UTF8`, провайдер `libc`,
`ru_RU.UTF-8` для сортировки и класса символов. Локаль есть в `locale -a`.
На таком окружении точная проба даёт совпадение.

Инструменты: PostgreSQL 18.7 (Homebrew), `initdb`, `pg_ctl`, `psql`
из `/opt/homebrew/bin`; rustc 1.97.1 (`8bab26f4f`, 2026-07-14),
Cargo 1.97.1 (`c980f4866`, 2026-06-30), Python 3.15.2 из
`/Users/pastor/.local/share/takt-verification-tools/bin`.

## Воспроизведение в новой сессии

Из корня нового точного кандидата. Каталог `pgdata` должен отсутствовать,
порт `57663` должен быть свободен. Для параллельной сессии заменить порт
и каталог во всех командах. Роль `takt763` существует только внутри
этого кластера; паролей и пользовательских данных нет. `trust` разрешён
только для этой одноразовой базы, TCP слушает `127.0.0.1`, сокет находится
в собственном каталоге. После запуска установлен обработчик остановки.

```sh
set -eu
export PATH="/Users/pastor/.local/share/takt-verification-tools/bin:/opt/homebrew/bin:$PATH"
export CARGO_TARGET_DIR="$PWD/target/takt-763"
export CARGO_BUILD_JOBS=2 MAKEFLAGS=-j2 PGCLIENTENCODING=UTF8
export TAKT_WEB_TEST_DB=postgresql://takt763@127.0.0.1:57663/takt763
mkdir -p "$CARGO_TARGET_DIR/evidence"
locale -a | rg '^ru_RU.UTF-8$'
initdb -D "$CARGO_TARGET_DIR/pgdata" --encoding=UTF8 \
  --locale=ru_RU.UTF-8 --locale-provider=libc \
  --username=takt763 --auth-local=trust --auth-host=trust
pg_ctl -D "$CARGO_TARGET_DIR/pgdata" \
  -l "$CARGO_TARGET_DIR/evidence/postgres.log" \
  -o "-h 127.0.0.1 -p 57663 -k $CARGO_TARGET_DIR" -w start
trap 'pg_ctl -D "$CARGO_TARGET_DIR/pgdata" -m fast -w stop' EXIT
createdb -h 127.0.0.1 -p 57663 -U takt763 \
  --encoding=UTF8 --locale=ru_RU.UTF-8 --template=template0 takt763
```

В данной среде первая попытка `initdb` внутри песочницы отказала на
`shmget: Operation not permitted`, код 1; незавершённый каталог удалён
самим `initdb`. Штатное выполнение тех же команд с разрешённым доступом
к локальным процессам и сети прошло: `initdb`, `pg_ctl start`, `createdb`
вернули 0. Ограничения песочницы не обходились.

До тестов выполнить следующий блок. Он завершается ошибкой при нарушении
кодировки, локали, регистра или поискового совпадения. В PostgreSQL 18
локали читаются из `pg_database`: прежние `SHOW lc_collate/lc_ctype`
отвергаются как неизвестные параметры. Первая проба с ними остановилась
на ошибке; итоговая проба ниже выполнена целиком, код 0.

```sh
psql -X "$TAKT_WEB_TEST_DB" -v ON_ERROR_STOP=1 <<'SQL'
\set ON_ERROR_STOP on
SHOW server_encoding;
SHOW client_encoding;
SELECT datname, pg_encoding_to_char(encoding) AS encoding, datlocprovider, datcollate, datctype FROM pg_database WHERE datname = current_database();
SELECT lower('Верёвкоукладчик') AS folded,
 'model Верёвкоукладчик {}' ILIKE '%верёвкоукладчик%' AS ilike_match,
 to_tsvector('russian', 'model Верёвкоукладчик {}') AS document,
 websearch_to_tsquery('russian', 'верёвкоукладчик') AS query,
 to_tsvector('russian', 'model Верёвкоукладчик {}') @@ websearch_to_tsquery('russian', 'верёвкоукладчик') AS fts_match;
DO $$
BEGIN
 IF current_setting('server_encoding') <> 'UTF8'
 OR current_setting('client_encoding') <> 'UTF8'
 OR (SELECT datcollate FROM pg_database WHERE datname = current_database()) <> 'ru_RU.UTF-8'
 OR (SELECT datctype FROM pg_database WHERE datname = current_database()) <> 'ru_RU.UTF-8'
 OR lower('Верёвкоукладчик') <> 'верёвкоукладчик'
 OR NOT ('model Верёвкоукладчик {}' ILIKE '%верёвкоукладчик%')
 OR NOT (to_tsvector('russian', 'model Верёвкоукладчик {}') @@ websearch_to_tsquery('russian', 'верёвкоукладчик'))
 THEN RAISE EXCEPTION 'TAKT-763: PostgreSQL search precondition failed';
 END IF;
END $$;
SQL
```

Полученный результат:

```text
 server_encoding
-----------------
 UTF8
(1 row)

 client_encoding
-----------------
 UTF8
(1 row)

 datname | encoding | datlocprovider | datcollate  |  datctype
---------+----------+----------------+-------------+-------------
 takt763 | UTF8     | c              | ru_RU.UTF-8 | ru_RU.UTF-8
(1 row)

     folded      | ilike_match |           document            |       query       | fts_match
-----------------+-------------+-------------------------------+-------------------+-----------
 верёвкоукладчик | t           | 'model':1 'веревкоукладчик':2 | 'веревкоукладчик' | t
(1 row)

DO
```

Провайдер `c` означает `libc`; обе локали равны `ru_RU.UTF-8`.
Полнотекстовый словарь нормализует `ё` в `е` одинаково у документа
и запроса, заглавная `В` преобразуется в строчную. `ILIKE` дополнительно
подтверждает регистронезависимость без полнотекстового словаря.

## Исходные тесты

```sh
cargo test --manifest-path web/server/Cargo.toml --locked --test retention \
  a_packed_project_is_searched_and_exported_like_any_other -- --exact --nocapture
cargo test --manifest-path web/server/Cargo.toml --locked --test retention -- --nocapture
```

Обе команды завершились кодом 0. Точный исходный тест:
`1 passed; 0 failed; 0 ignored; 6 filtered out`, 0.27 с.
Весь набор: `7 passed; 0 failed; 0 ignored; 0 filtered out`, 0.52 с.
Сообщений о пропуске нет. Первая сборка заняла 53.49 с.

```text
    Finished `test` profile [unoptimized + debuginfo] target(s) in 0.24s
     Running tests/retention.rs (target/takt-763/debug/deps/retention-7bc806a2fd9302bc)

running 7 tests
test removing_a_project_takes_its_files_off_the_disk ... ok
test a_packed_project_is_searched_and_exported_like_any_other ... ok
test a_packed_project_accepts_a_write_after_unpacking ... ok
test a_touch_resets_the_countdown ... ok
test an_orphaned_directory_is_swept_but_a_young_one_is_left_alone ... ok
test a_stale_project_is_packed_and_comes_back_on_the_first_touch ... ok
test sweeping_orphans_spares_the_neighbours_and_takes_the_packed_form ... ok

test result: ok. 7 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.52s

```

Файлы `web/server`, `takt-project` и `scripts` имеют пустой diff
относительно исходного `971f6630`. SHA-256 исходного теста до и после:
`4aa9941057c86f56781a646931ae230235bad2a76a78c1a7623782a1606c4c6b`.
Продукт, тесты, миграции, проверки и ожидания не менялись.
Новых свидетельств продуктового дефекта в этом объёме не получено.

Локальные журналы сохранены в `target/takt-763/evidence/`:
`initdb.log`, `postgres.log`, `preflight.sql`, `preflight.log`,
`retention-exact.log`, `retention-suite.log`, `stop.log`.
Они производные и не входят в коммит; существенные результаты приведены здесь.

После своей работы остановить кластер, затем снять обработчик остановки:

```sh
pg_ctl -D "$CARGO_TARGET_DIR/pgdata" -m fast -w stop
trap - EXIT
pg_ctl -D "$CARGO_TARGET_DIR/pgdata" status
```

Фактический `stop`: код 0, `server stopped`.
Последующий `status`: код 3, `no server running` — ожидаемая остановка.
Каталог данных оставлен только в игнорируемом `target/takt-763/pgdata`.
Для следующего нового кластера нужен отсутствующий каталог, поэтому
использовать новое имя каталога либо заранее убрать только свой остановленный
одноразовый кластер. Чужие процессы и базы не затрагивались.

Сборка идёт только в `target/takt-763`, два задания. Статика для этого
набора не нужна: проверяется архив исходников без генерации кода.
Полный precheck, `make check`, стенд, SSH, Docker, слияние и push
в этой сессии не выполнялись. Настройки остальных полных ворот
задаёт новая сессия выкатчика. Предусловная проба и retention не заменяют
полный прогон нового кандидата.

## Проверка документов

Анализатор стиля выполнен без baseline для трёх явных файлов:
этого отчёта, `docs/CONTEXT.md`, `docs/PROTOCOL.md` — нарушений нет,
код 0. Штатная проверка относительных ссылок разобрала 515 ссылок,
битых нет, код 0. `git diff --check` завершился кодом 0.
