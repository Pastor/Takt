# TAKT-780 — синхронизация производных webview

## Исходная база и RED

1 декабря 2026. Отдельный worktree `/Users/pastor/.codex/worktrees/f092/Takt`,
ветка `codex/takt-780`, точная база `770d8e114fdd6bedc55d894cd209e41e4c624341`.
Задача2057 взята в work. Прочитаны AGENTS/RTK, rules/skills agent22,
полные R80/R84/S45, builder/checker/selftest и контракт `gatelib.py`.

`python3 scripts/check-plugin-webview.py` → **1** до генерации:

```text
  ОШИБКА: ресурсы панели плагина разошлись со страницей:
    разошёлся со страницей: app.css
    разошёлся со страницей: i18n/en.json
    разошёлся со страницей: i18n/ru.json
    разошёлся со страницей: scheme-settings.js
  Пересоберите: scripts/build-plugin-webview.py
```

`bash scripts/test-check-plugin-webview.sh` → **1** до генерации:

```text
Проба проверки ресурсов панели плагина...
  ПРОВАЛ: W0 согласованное дерево отвергнуто
```

## Предварительная штатная генерация

`python3 scripts/build-plugin-webview.py` → **0**, 21 файл.
Изменены ровно app.css, i18n/en.json, i18n/ru.json, scheme-settings.js;
производные вручную не редактировались. Повторная генерация даёт идентичный
`git diff --binary` (`cmp` → **0**).

Checker → **0**, фактически разобрано21, граница10. W0–W4 → **0**:
согласованное дерево принимается; ручная правка app.css, удаление panels.js
и лишний stray.js отклоняются; восстановленное дерево принимается.
Нижняя граница и формат входов не менялись.

Это предварительные байты исходной базы. Окончательная синхронизация,
полный check-web и Gradle/JAR/ZIP фиксируются после включения согласованного
координатором SHA TAKT-779. Ready до этого не выполняется.

Предварительные SHA256:

```text
7c696cfbf59569e5f6a6b9b4980c13ac0e3bda138fbf01f8c51fb90feef90755  app.css
2614ab46663c9ad3edd6f43ff0ec8688e734df24ae6a06519e51a3671541d64f  i18n/en.json
e1e39c02bb45e3a14510abceb8567c1d493e694e85a18be168c5deff91677275  i18n/ru.json
bd02ee017b3c53d4e2b151c96d9bf2d12cfb3dd22eb1de16ca2bfe180d6f6780  scheme-settings.js
```

## Границы результата

Нативный UI и работоспособность Takt Scheme этой сверкой не доказаны;
прежний дефект TAKT-768 не исправлялся. Полный precheck/make check,
стенд/SSH, выкатка, merge в main/v2 и push не выполнялись.
Продуктовые источники, генератор, checker/selftest, версии и lock не менялись.
