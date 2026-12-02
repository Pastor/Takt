#!/usr/bin/env bash
# Тест настройки nginx на общем стенде.
#
# Что доказывает:
#
# N1 сниппет несёт префикс во всех местах (локейшен, редирект, заголовок);
# N2 **завершающей косой в `proxy_pass` нет** - префикс обязан доехать до
#       сервера: он вкладывает под него весь роутер;
# N3 **своего `server`-блока нет и локейшенов от корня нет**: домен занят
#       соседом, второй блок с тем же именем nginx игнорирует, а корневой
#       `/api/` отобрал бы у соседа адрес;
# N4 заголовок кеша не переопределяется: правило живёт в сервисе;
# N5 вставка включения **идемпотентна** и попадает в обслуживающий блок, а
#       не в тот, что перенаправляет на https;
# N6 негодный префикс отвергается;
# N7 скрипт стенда знает про префикс (`<префикс>/health`);
# N8 стек изолирован именем проекта: тома соседа не делятся с нашими.
#
# Ни nginx, ни прав root не нужно: скрипт умеет печатать (`--print`) и
# вставлять во временный файл (`--insert-only`). Иначе правило проверялось бы
# только на стенде - то есть уже после того, как соседа уронили.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SETUP="$ROOT/scripts/setup-nginx-takt.sh"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "Сторож настройки nginx на общем стенде (фича 0531)..."

render() {
  PREFIX="${1:-/takt}" SERVER_NAME=stand.example.org BACKEND=127.0.0.1:8730 \
    "$SETUP" --print
}
render > "$WORK/conf"

# -- N1 -----------------------------------------------------------------------
for needle in "location = /takt {" "location /takt/ {" "X-Forwarded-Prefix /takt" "return 301 /takt/;"; do
  grep -qF "$needle" "$WORK/conf" || { echo "  ПРОВАЛ: N1 нет '$needle'"; exit 1; }
done
echo "  OK: N1 префикс стоит в локейшене, редиректе и заголовке"

# -- N2 -----------------------------------------------------------------------
# Косая в `proxy_pass` срезает префикс, а сервер вкладывает под него весь
# роутер: со срезанием сервис получает адрес, которого у него нет. Наружу тогда
# работает только редирект, всё остальное отвечает 404 при здоровом стеке
#
if grep -qF "proxy_pass http://takt_backend/;" "$WORK/conf"; then
  echo "  ПРОВАЛ: N2 в proxy_pass завершающая косая — префикс срезается,"
  echo "          и сервис под префиксом отвечает 404 на собственные адреса"
  exit 1
fi
grep -qF "proxy_pass http://takt_backend;" "$WORK/conf" || {
  echo "  ПРОВАЛ: N2 нет проксирования на апстрим"
  exit 1
}
echo "  OK: N2 префикс доезжает до сервера — косой в proxy_pass нет"

# -- N3 -----------------------------------------------------------------------
# Своего server-блока быть не должно вовсе: домен занят соседом.
if grep -qE '^\s*server\s*\{' "$WORK/conf"; then
  echo "  ПРОВАЛ: N3 скрипт создаёт свой server-блок — он отберёт домен у соседа"
  exit 1
fi
BAD="$(grep -oE '^\s*location [^{]*\{' "$WORK/conf" \
      | sed 's/^[[:space:]]*location //; s/[[:space:]]*{//' \
      | grep -vE '^(= )?/takt' | grep -vE '^@takt' || true)"
if [[ -n "$BAD" ]]; then
  echo "  ПРОВАЛ: N3 есть локейшены вне префикса:"
  printf '    %s\n' $BAD
  exit 1
fi
echo "  OK: N3 своего server-блока нет, локейшены только под префиксом"

# -- N4 -----------------------------------------------------------------------
if grep -qE 'add_header[[:space:]]+Cache-Control|proxy_hide_header[[:space:]]+Cache-Control' "$WORK/conf"; then
  echo "  ПРОВАЛ: N4 конфиг переопределяет заголовок кеша — правило живёт в сервисе"
  exit 1
fi
echo "  OK: N4 заголовок кеша проходит от сервиса как есть"

# -- N5 -----------------------------------------------------------------------
# Сайт соседа: два блока, как у него, - 80 перенаправляет, 443 обслуживает.
cat > "$WORK/site" <<'SITE'
server {
    listen 80;
    server_name stand.example.org;
    location ^~ /.well-known/acme-challenge/ { root /var/www/certbot; }
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl;
    server_name stand.example.org;
    location / { return 404; }
    location /api/ { proxy_pass http://kjuru_backend; }
}
SITE
cp "$WORK/site" "$WORK/site.orig"
"$SETUP" --insert-only "$WORK/site" >/dev/null
"$SETUP" --insert-only "$WORK/site" >/dev/null
COUNT="$(grep -c 'takt-locations.conf' "$WORK/site" || true)"
if [[ "$COUNT" != "1" ]]; then
  echo "  ПРОВАЛ: N5 включений $COUNT — вставка не идемпотентна"
  exit 1
fi
# Включение обязано попасть в обслуживающий блок: в блоке-перенаправлении оно
# отдавало бы Takt по голому http в обход редиректа.
if ! awk '/listen 443/,0' "$WORK/site" | grep -q 'takt-locations.conf'; then
  echo "  ПРОВАЛ: N5 включение попало не в обслуживающий блок"
  sed -n '1,30p' "$WORK/site"
  exit 1
fi
# Чужого не тронули: строки соседа на месте.
while read -r original; do
  [[ -z "$original" ]] && continue
  grep -qF "$original" "$WORK/site" || {
    echo "  ПРОВАЛ: N5 из сайта соседа пропала строка: $original"
    exit 1
  }
done < "$WORK/site.orig"
echo "  OK: N5 включение одно, в обслуживающем блоке, чужое не тронуто"

# -- N6 -----------------------------------------------------------------------
for bad in "takt" "/takt/" "/такт" "/a b" "/"; do
  if render "$bad" >/dev/null 2>&1; then
    echo "  ПРОВАЛ: N6 негодный префикс '$bad' принят"
    exit 1
  fi
done
echo "  OK: N6 негодный префикс отвергнут"

# -- N7 -----------------------------------------------------------------------
grep -q 'TAKT_WEB_BASE_PATH' "$ROOT/scripts/stand.sh" || {
  echo "  ПРОВАЛ: N7 скрипт стенда не знает про префикс — живой стенд объявлялся"
  echo "          бы мёртвым: /health под префиксом живёт по <префикс>/health"
  exit 1
}
echo "  OK: N7 скрипт стенда спрашивает /health с учётом префикса"

# -- N8 -----------------------------------------------------------------------
# Без явного имени проекта `docker compose` берёт имя каталога (`deploy`), и
# тома соседа с тем же именем каталога делились бы с нашими молча.
grep -qE '^name: takt$' "$ROOT/web/deploy/docker-compose.yml" || {
  echo "  ПРОВАЛ: N8 у стека нет явного имени проекта"
  exit 1
}
# Исполняем копию штатного скрипта; локальные арбитры записывают аргументы
# обеих веток Compose и не обращаются к Docker daemon.
mkdir -p "$WORK/compose-tree/scripts" "$WORK/compose-tree/web/deploy" "$WORK/compose-bin"
cp "$ROOT/scripts/stand.sh" "$WORK/compose-tree/scripts/stand.sh"
cp "$ROOT/web/deploy/docker-compose.yml" "$WORK/compose-tree/web/deploy/"
cat > "$WORK/compose-bin/docker" <<'DOCKER'
#!/usr/bin/env python3
import json
import os
from pathlib import Path
import sys

name = Path(sys.argv[0]).name
args = sys.argv[1:]
kind = os.environ["N8_COMPOSE_KIND"]
if name == "docker" and args == ["compose", "version"]:
    sys.exit(0 if kind == "plugin" else 1)
if name == "docker":
    if kind != "plugin" or args[:1] != ["compose"]:
        sys.exit(1)
elif kind != "legacy":
    sys.exit(1)
Path(os.environ["N8_ARGV"]).write_text(json.dumps([name, *args]), encoding="utf-8")
DOCKER
cp "$WORK/compose-bin/docker" "$WORK/compose-bin/docker-compose"
chmod +x "$WORK/compose-bin/"{docker,docker-compose}

check_project_args() {
  local stand="$1" kind="$2" override="$3" expected="${3:-takt}"
  local capture="$WORK/compose-argv.json"
  rm -f "$capture"
  (
    if [[ -n "$override" ]]; then export COMPOSE_PROJECT_NAME="$override"
    else unset COMPOSE_PROJECT_NAME
    fi
    unset DOCKER_CONTEXT
    export DOCKER_HOST="unix://$WORK/no-docker-daemon.sock"
    PATH="$WORK/compose-bin:$PATH" N8_COMPOSE_KIND="$kind" N8_ARGV="$capture" \
      bash "$stand" down >/dev/null
  ) || return 1
  python3 - "$capture" "$kind" "$expected" <<'PYARGS'
import json
from pathlib import Path
import sys

argv = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
prefix = ["docker", "compose"] if sys.argv[2] == "plugin" else ["docker-compose"]
assert argv[:len(prefix)] == prefix, argv
args = argv[len(prefix):]
projects = []
for index, arg in enumerate(args):
    if arg in ("-p", "--project-name"):
        assert index + 1 < len(args), argv
        projects.append(args[index + 1])
    elif arg.startswith("--project-name="):
        projects.append(arg.split("=", 1)[1])
assert projects == [sys.argv[3]], argv
assert args[-1] == "down", argv
PYARGS
}

python3 - "$WORK/compose-tree/scripts/stand.sh" "$WORK/compose-tree/scripts/no-project.sh" <<'PYMUTANT'
from pathlib import Path
import sys

source = Path(sys.argv[1]).read_text(encoding="utf-8")
needle = '-p "$PROJECT" '
assert source.count(needle) == 2, "Не найдены обе ветки передачи имени проекта"
Path(sys.argv[2]).write_text(source.replace(needle, ""), encoding="utf-8")
PYMUTANT
for kind in plugin legacy; do
  for project in "" takt-isolated-test; do
    check_project_args "$WORK/compose-tree/scripts/stand.sh" "$kind" "$project" || {
      echo "  ПРОВАЛ: N8 имя проекта не передано в $kind (переопределение '$project')"
      exit 1
    }
  done
  if check_project_args "$WORK/compose-tree/scripts/no-project.sh" "$kind" "" >/dev/null 2>&1; then
    echo "  ПРОВАЛ: N8 потеря имени проекта в $kind не поймана"
    exit 1
  fi
done
echo "  OK: N8 default и override переданы обеим веткам Compose; потеря имени поймана"
if grep -qE '^\s+- "\$\{[A-Z_]*DB_PORT' "$ROOT/web/deploy/docker-compose.yml"; then
  echo "  ПРОВАЛ: N8 стек публикует порт базы — на стенде 5432 занят соседом"
  exit 1
fi
echo "  OK: N8 стек изолирован именем проекта, порт базы наружу не публикуется"

# -- N9 -----------------------------------------------------------------------
# Наш файл включается внутрь server-блока соседа, и директива уровня блока в
# нём - это директива В его блоке. Повтор client_max_body_size nginx считает
# ошибкой ("directive is duplicate"), и конфигурация перестаёт приниматься
# Целиком: сосед не переживёт следующий reload. Замер 2026-09-05: у соседа на
# стенде client_max_body_size 32m в его же snippet, включённом в оба блока.
OUTSIDE="$(awk '
  /^### \/etc\/nginx\/snippets\/takt-locations\.conf/ { inside = 1; next }
  /^### / { inside = 0 }
  inside {
    line = $0
    sub(/#.*/, "", line)
    gsub(/^[ \t]+|[ \t]+$/, "", line)
    if (line == "") next
    if (depth == 0 && line !~ /^location/ && line !~ /^}/) print line
    depth += gsub(/{/, "{", line) - gsub(/}/, "}", line)
  }
' "$WORK/conf")"
if [[ -n "$OUTSIDE" ]]; then
  echo "  ПРОВАЛ: N9 директива уровня блока в файле локейшенов:"
  echo "$OUTSIDE" | sed 's/^/          /'
  echo "          она попадёт в server-блок СОСЕДА — повтор ломает весь конфиг"
  exit 1
fi
echo "  OK: N9 директив уровня блока нет — чужой server-блок не задет"

# -- N10 ----------------------------------------------------------------------
# Тело конфигурации печатается heredoc-ом с подстановкой (иначе не доедет
# ${PREFIX}), и потому bash исполняет обратные кавычки - даже в комментариях.
# Замер выкладки 2026-09-05: комментарий с `/takt/health` дал на стенде
# "/takt/health: No such file or directory", а в положенный файл вместо пути
# попала пустота. Печать обязана быть молчаливой: сообщение в stderr означает,
# что часть конфигурации выполнилась как команда.
render_err="$(PREFIX=/takt SERVER_NAME=stand.example.org BACKEND=127.0.0.1:8730 \
  "$SETUP" --print 2>&1 >/dev/null)"
if [[ -n "$render_err" ]]; then
  echo "  ПРОВАЛ: N10 печать конфигурации не молчит — heredoc что-то исполнил:"
  echo "$render_err" | head -3 | sed 's/^/    /'
  exit 1
fi
echo "  OK: N10 печать конфигурации молчалива — подстановок в тексте нет"

# -- N11 ----------------------------------------------------------------------
# Адреса приёмника выкатки - точные и уходят на свой апстрим: префиксный
# локейшен отдал бы приёмнику чужие адреса, а апстрим сервиса - уведомление
# сервису, который выкатка перезапускает.
for needle in "upstream takt_hook {" "location = /takt/hooks/github {" "location = /takt/hooks/status {"; do
  grep -qF "$needle" "$WORK/conf" || { echo "  ПРОВАЛ: N11 нет '$needle'"; exit 1; }
done
HOOKS="$(awk '/location = \/takt\/hooks\//,/^}/' "$WORK/conf")"
if [[ "$(grep -c 'proxy_pass http://takt_hook;' <<<"$HOOKS")" != "2" ]] \
   || grep -q 'takt_backend' <<<"$HOOKS"; then
  echo "  ПРОВАЛ: N11 адреса приёмника уходят не на его апстрим:"
  echo "$HOOKS" | sed 's/^/    /'
  exit 1
fi
grep -q 'client_max_body_size 1m;' <<<"$HOOKS" \
  || { echo "  ПРОВАЛ: N11 у уведомления нет своего предела тела"; exit 1; }
echo "  OK: N11 приёмник выкатки - точные адреса на свой апстрим"

# -- N12 ----------------------------------------------------------------------
# Предел загрузки проекта сохраняется при обновлении конфигурации, а приёмник
# уведомлений выше остаётся ограничен собственным малым пределом.
grep -q 'client_max_body_size 10m;' "$WORK/conf" \
  || { echo "  ПРОВАЛ: N12 предел загрузки проекта не равен 10 МиБ"; exit 1; }
BODY_LIMIT=12m "$SETUP" --print > "$WORK/limit-override"
grep -q 'client_max_body_size 12m;' "$WORK/limit-override" \
  || { echo "  ПРОВАЛ: N12 переопределение предела потеряно"; exit 1; }
grep -qF 'TAKT_WEB_BODY_LIMIT: ${TAKT_WEB_BODY_LIMIT:-10485760}' \
  "$ROOT/web/deploy/docker-compose.yml" \
  || { echo "  ПРОВАЛ: N12 Compose не передаёт серверу предел 10 МиБ"; exit 1; }
echo "  OK: N12 предел 10 МиБ, override и передача настройки сервису"

# -- N13 ----------------------------------------------------------------------
# Одна директива остаётся той же при другом комментарии или оформлении пути.
python3 - "$SETUP" "$WORK" <<'PY'
from pathlib import Path
import stat
import subprocess
import sys

setup, work = sys.argv[1], Path(sys.argv[2])
managed = "    include /etc/nginx/snippets/takt-locations.conf; # Takt (scripts/setup-nginx-takt.sh)"
original = "    include /etc/nginx/snippets/takt-locations.conf; # сосед"
template = "server {\n    listen 443 ssl;\n    server_name stand.example.org;\nINCLUDES\n    include snippets/other-locations.conf;\n}\n"

def run(path):
    subprocess.run([setup, "--insert-only", str(path)], check=True, capture_output=True)

variants = [
    original,
    "\tinclude\t/etc/nginx/snippets/takt-locations.conf ; # иной комментарий",
    '    include "snippets/takt-locations.conf";',
    "    include '/etc/nginx/snippets/./takt-locations.conf';",
]
for index, include in enumerate(variants):
    path = work / f"existing-{index}"
    before = template.replace("INCLUDES", include).encode()
    path.write_bytes(before)
    run(path)
    run(path)
    assert path.read_bytes() == before, f"N13 изменено существующее включение {index}"

path = work / "duplicate"
before = template.replace("INCLUDES", f"{managed}\n{original}").encode()
path.write_bytes(before)
run(path)
assert path.read_text() == template.replace("INCLUDES", original), "N13 собственный дубль не устранён"
backups = list(work.glob(".duplicate.takt-backup-*"))
assert len(backups) == 1 and backups[0].read_bytes() == before, "N13 нет точной резервной копии"
assert stat.S_IMODE(backups[0].stat().st_mode) == 0o600, "N13 резервная копия доступна другим"
run(path)
assert len(list(work.glob(".duplicate.takt-backup-*"))) == 1, "N13 повторный запуск переписал сайт"

target, alias = work / "symlink-target", work / "enabled-site"
target.write_text(template.replace("INCLUDES", f"{managed}\n{original}"))
target.chmod(0o640)
alias.symlink_to(target)
run(alias)
assert alias.is_symlink(), "N13 ссылка sites-enabled заменена файлом"
assert target.read_text() == template.replace("INCLUDES", original), "N13 целевой сайт не исправлен"
assert stat.S_IMODE(target.stat().st_mode) == 0o640, "N13 изменены права сайта"

path = work / "commented"
commented = f"# {managed}"
path.write_text(template.replace("INCLUDES", commented))
run(path)
lines = path.read_text().splitlines()
assert commented in lines and sum(line.strip() == managed.strip() for line in lines) == 1, "N13 комментарий принят за директиву"

path = work / "foreign"
foreign = "    include /etc/nginx/foreign/takt-locations.conf;"
path.write_text(template.replace("INCLUDES", foreign))
run(path)
assert foreign in path.read_text().splitlines(), "N13 изменён чужой include"
assert managed in path.read_text().splitlines(), "N13 чужой путь принят за собственный"
print("  OK: N13 формат включения, собственный дубль, резервная копия и чужие строки")
PY

python3 "$ROOT/scripts/test-nginx-projects-http.py"

echo "  Сторож настройки nginx: проверки N1…N13 пройдены; статус HTTP N14 указан выше."
