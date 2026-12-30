---
okf_version: 0.2
format: 2
type: Task
key: TAKT-849
list: ТАКТ
title: Отказывать при ошибке тестового стенда с явно заданной БД вместо тихого пропуска
status: todo
priority: mid
kind: BUG
author: pastor
model: gpt-6
links:
  relates:
  - TAKT-823
  - TAKT-835
  - TAKT-836
generated:
  by: agent/gpt-6
  for: human:pastor
  at: 2026-12-12T19:05:37Z
published: 2026-12-12T19:05:37Z
created: 2026-12-12T19:05:37Z
updated: 2026-12-12T19:05:37Z
anal:
  project: 22
  id: 2209
  version: 1
checksum: sha256:4a958271ab7d5c57bbf4487019ee0664707dc5bec622a9c8d15e9cadf70c11bd
---

## Что не так
В web/server/tests/common/mod.rs Stand::open_with возвращает None через .ok()? не только когда отсутствует TAKT_WEB_TEST_DB, но и при ошибке pool/get/schema/prepare/store/config. Многие HTTP-тесты при None вызывают skipped и возвращают успех. skipped всегда пишет «не задан TAKT_WEB_TEST_DB — базы нет», даже если URI был задан, а инициализация сломалась. Без nocapture такой отказ скрыт. Найдено чтением exact19df470d; отдельное negative runtime воспроизведение ещё не выполнялось.

## Как воспроизвести
На owned local test environment запустить health_answers_only_when_the_database_answers с явно заданным заведомо недоступным test DB endpoint и --nocapture. Проверить реальный exit и отсутствие HTTP assertion path; сравнить с окружением без переменной и с корректной owned БД. Не обращаться к стенду/чужой БД. Никаких секретов URI в выводе.

## След
common/mod.rs:63–95: несколько .ok()? после чтения URL. http.rs: health_answers_only_when_the_database_answers и registration_gives_a_pair_and_the_login_is_taken_after возвращают skipped при None. Диагностический текст не различает отсутствие конфигурации и фактическую ошибку.

## Что сделать
При явно заданной БД ошибка инициализации должна валить тест с безопасным конкретным этапом/причиной, не превращаться в skip. Согласованную политику локального запуска без БД сохранить; обязательный release check должен надёжно отказывать при любом runtime skip. Добавить содержательные process проверки missing/unreachable/valid DB, без зеркальных тестов реализации. Не раскрывать credentials. **Не трогать:** frozen выпуск823/его текущие исходники, продуктовые квоты/ACL/схему, версии/ZIP/56пользовательскихудалений. Сейчас только todo; не блокировать проверяемый выпуск, где realDB/nocapture доказываются отдельно.

## Где посмотреть глазами
UI не меняется. В отрицательном test run — nonzero и причина инициализации вместо успешного теста с сообщением об отсутствующей БД.

## Готово, когда
При заданном недоступном endpoint owning тест/check реально nonzero; корректная owned DB выполняет assertions; запуск без переменной соответствует явному контракту; полные затронутые server checks зелёные, источники и текущие данные стенда не менялись.
