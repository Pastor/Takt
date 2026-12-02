#!/usr/bin/env python3
"""Проверить и собрать импортируемый проект TAKT-788 без внешних Python-пакетов.

Ожидания берутся из авторских сценариев, а не перезаписываются трассой модели.
Подробный отчёт остаётся у вызывающего; в ZIP попадают только файлы проекта
и воспроизводимый вывод целей/viewport. Запуск из любого каталога.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile
from stacker_routes import travel_expectation, POSITION, OUTPUTS, ensure_project

ROOT = Path(__file__).resolve().parent.parent
PROJECT = ensure_project(ROOT)
BINS = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target/precheck")) / "debug"
TAKTC = BINS / "taktc"
SIM = BINS / "takt-sim"
LSP = BINS / "takt-lsp"
LIMIT_FILE = 64 * 1024
LIMIT_PROJECT = 512 * 1024
LIMIT_FILES = 32


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def run(args, allowed=(0,)):
    result = subprocess.run([str(x) for x in args], capture_output=True, text=True)
    require(result.returncode in allowed,
            f"Команда {args} вернула {result.returncode}:\n{result.stderr}\n{result.stdout}")
    return result


def verify_sources(manifest):
    names = [f["name"] for f in manifest["files"]]
    actual = {p.name for p in PROJECT.iterdir() if p.is_file()} - {"takt-project.json"}
    require(set(names) == actual and len(names) == len(set(names)), "Состав манифеста разошёлся с файлами")
    require(len(names) <= LIMIT_FILES, "Превышена квота числа файлов")
    total = 0
    kinds = {".takt": "takt", ".takt-ui": "layout", ".takt-map": "address_map",
             ".json": "scenario", ".md": "markdown"}
    for file in manifest["files"]:
        name = file["name"]
        require(re.fullmatch(r"[A-Za-z_][A-Za-z0-9_.-]{0,63}", name), f"Недопустимое имя {name}")
        path = PROJECT / name
        require(kinds[path.suffix] == file["kind"], f"Неверный род {name}")
        size = len(path.read_text().encode("utf-8"))
        require(size <= LIMIT_FILE, f"Файл {name}: {size} > {LIMIT_FILE}")
        total += size
    require(total <= LIMIT_PROJECT, f"Проект: {total} > {LIMIT_PROJECT} байт")
    require(manifest["main_file"] in names and manifest["main_scenario"] in names, "Нет активных файлов")
    run([TAKTC, "fmt", "--check", PROJECT / "stacker.takt"])
    print(f"Состав: {len(names)}/{LIMIT_FILES} файлов, {total}/{LIMIT_PROJECT} байт")


def verify_properties():
    result = run([TAKTC, "verify", "--json", PROJECT / "stacker.takt"], allowed=(1,))
    report = json.loads(result.stdout)
    require(report["schema_version"] == 1 and report["summary"] == "incomplete", "Неверная форма отчёта verify")
    ltls = [p for p in report["properties"] if p["kind"] == "ltl"]
    guards = [p for p in report["properties"] if p["kind"] == "guard"]
    require(len(ltls) == 33 and all(p["status"] == "proven" for p in ltls), "LTL не доказаны полностью")
    require(len(guards) == 41 and all(
        p["status"] == "not_checked" and p["reason"] == "runtime_guard_not_model_checked"
        for p in guards), "Неожиданный статус runtime Guard")
    require(len(report["properties"]) == 74, "Изменился состав обязательств")
    print("LTL: 33 proven (локальная control_kripke); Guard: 41 runtime, verify их не доказывает")


def verify_address_map():
    result = run([TAKTC, "address-map", "--emit", "json", "--address-map",
                  PROJECT / "stacker.takt-map", PROJECT / "stacker.takt"])
    report = json.loads(result.stdout)
    ports = report["ports"]
    declared = set(re.findall(r"^(?:in|out)\s+(\w+):", (PROJECT / "stacker.takt").read_text(), re.M))
    require(len(ports) == 19 and {p["name"] for p in ports} == declared,
            "Карта должна покрывать все 19 портов")
    require(all(p["source"] == "external" and p["address"] is not None for p in ports),
            "Порт не назначен внешней картой")
    require(all(int(p["address"], 16) % 4 == 0 for p in ports), "Нарушено выравнивание MMIO")
    require(len({(p["address"], p["bit"]) for p in ports}) == 19, "Адреса портов совпадают")
    print("Карта адресов: 19/19 портов, все из внешней карты, 4-байтовое выравнивание")
    return result.stdout


def verify_scenarios(manifest):
    declared_outputs = tuple(sorted(re.findall(r'^out\s+(\w+):', (PROJECT / 'stacker.takt').read_text(), re.M)))
    require(declared_outputs == OUTPUTS, 'Изменился позиционный контракт выходов сценариев')
    scenarios = [f["name"] for f in manifest["files"] if f["kind"] == "scenario"]
    require(len(scenarios) == 28, "Ожидалось 28 сценариев")
    positive = negative = steps = comparisons = 0
    visited = set()
    for name in scenarios:
        path = PROJECT / name
        scenario = json.loads(path.read_text())
        failure = scenario[-1].get("_failure")
        expected_states = []
        states = None
        inputs = {}
        previous = None
        for index, step in enumerate(scenario, 1):
            inputs.update(step.get('in_ports', {}))
            # Промежуточные отсчёты хранят все 8 ожидаемых выходов в JSON.
            # Дополнительно проверяем все 11 переменных и состояния по
            # независимому правилу ожидания, а не по записанной трассе модели.
            if '_step' not in step:
                expected = travel_expectation(previous, inputs)
                require(step['guard']['out'] == expected['guard']['out'], f'Команда изменилась в пути {name}:{index}')
                step.update(expected)
            require("_failure" not in step or index == len(scenario), f"Ранний _failure в {name}")
            states = step.get("_states", states)
            require(states is not None and len(states) == 3, f"Нет ожидаемых состояний {name}:{index}")
            if not step.get("_failure"):
                require(len(step.get("guard", {}).get("out", {})) == 8, f"Не все выходы проверены {name}:{index}")
                require(len(step["guard"].get("vars", {})) == 11, f"Не все переменные проверены {name}:{index}")
                expected_states.append((index, states))
                comparisons += 19
            previous = step | {'_states': states}
        # Каждый штатный отсчёт - один соседний узел маршрута, без диагонали.
        position = None
        for index, step in enumerate(scenario, 1):
            if index == 1:
                sensors = step['in_ports'].copy()
            else:
                sensors.update(step.get('in_ports', {}))
            current = [sensors[k] for k in POSITION]
            if position is not None and not step.get('_failure'):
                delta = [abs(a-b) for a,b in zip(current,position)]
                require(sum(delta) <= 1, f'Скачок позиции {name}:{index}')
                require(not delta[0] or current[1] == position[1] == 0, f'X вне поперечного проезда {name}:{index}')
                if sum(delta):
                    previous_out = scenario[index-2]['guard']['out']
                    require(previous_out[OUTPUTS.index('cmd_fork')] == 0, f'Движение с выдвинутыми вилами {name}:{index}')
            position = current
        # Нативный JSON тоже проверяется; расширенный вариант добавляет
        # независимые ожидания переменных к каждому промежуточному отсчёту.
        with tempfile.TemporaryDirectory(prefix='stacker-check-') as temp:
            checked = Path(temp) / name
            checked.write_text(json.dumps(scenario, ensure_ascii=False))
            run([SIM, '--lang', 'ru', PROJECT / 'stacker.takt', '-s', checked], allowed=(1,) if failure else (0,))
        result = run([SIM, "--lang", "ru", PROJECT / "stacker.takt", "-s", path],
                     allowed=(1,) if failure else (0,))
        diagnostics = [line for line in result.stderr.splitlines() if not any(code in line for code in ('[SE-055]', '[SIM-037]'))]
        if failure:
            require(f"нарушен инвариант '{failure}' (SIM-025)" in result.stderr,
                    f"{name}: не тот инвариант\n{result.stderr}")
            require(f"на шаге {len(scenario)}:" in result.stderr, f"{name}: останов не на ожидаемом шаге")
            require(len(diagnostics) == 2, f"{name}: посторонняя ошибка\n{diagnostics}")
            negative += 1
        else:
            require(not diagnostics, f"{name}: посторонние диагностики\n{diagnostics}")
            require(f"Выполнено {len(scenario)} шагов" in result.stdout, f"{name}: неполный прогон")
            positive += 1
        observed = [(int(m[1]), m[2].split(", ")) for m in
                    re.finditer(r"Шаг\s+(\d+).*?\[([^\]]*)\]", result.stdout)]
        require(observed == expected_states, f"{name}: последовательность состояний разошлась")
        for _, states in observed:
            visited.update(states)
        steps += len(scenario)
    graph = json.loads(run([LSP, "--graph", PROJECT / "stacker.takt"]).stdout)
    require(graph["execution"].get("unavailable") is None, "Граф исполнения недоступен")
    declared = {n["name"] for s in graph["sheets"] if s["path"] != "/" for n in s["nodes"]}
    require(visited == declared, f"Непокрытые состояния: {declared - visited}")
    print(f"Сценарии: {positive} успешных, {negative} ожидаемых SIM-025; {steps} тактов, "
          f"{comparisons} сравнений значений; посещено {len(visited)} состояний из {len(declared)}")


def build(output):
    manifest = json.loads((PROJECT / "takt-project.json").read_text())
    verify_sources(manifest)
    verify_properties()
    verify_scenarios(manifest)
    address_json = verify_address_map()
    with tempfile.TemporaryDirectory(prefix="takt-stacker-") as tmp:
        work = Path(tmp)
        generated = work / "generated"
        (generated / "addresses").mkdir(parents=True)
        (generated / "addresses/stacker.ports.json").write_text(address_json)
        for target in ("c", "st", "rust", "sv", "c-hal", "st-at", "sv-mmio"):
            (generated / target).mkdir(parents=True)
            args = [TAKTC, "compile", "-t", target]
            if target in ("c-hal", "st-at", "sv-mmio"):
                args += ["--address-map", PROJECT / "stacker.takt-map"]
            if target == "sv-mmio":
                args += ["--bus=apb"]
            result = run([*args, PROJECT / "stacker.takt", "-o", generated / target])
            require("[SE-139]" not in result.stderr, "Пересечение физических адресов")
            warnings = sorted(set(re.findall(r"\[(ST-\d+|RS-\d+|SV-\d+)\]", result.stderr)))
            print(f"Генерация {target}: OK" + (f"; предупреждения {', '.join(warnings)}" if warnings else ""))
        run([SIM, "export", PROJECT, "--format", "svg", "-o", generated / "viewport"])
        require(len(list((generated / "viewport").glob("*.svg"))) == 5, "Ожидалось пять листов viewport")
        run([SIM, "export", PROJECT, "--format", "gif", "--sheet", "MovementController",
             "-s", manifest["main_scenario"], "--pause", "300", "-o", generated / "viewport"])
        output.parent.mkdir(parents=True, exist_ok=True)
        # Фиксированная дата и порядок записей: одинаковые файлы дают одинаковый ZIP.
        with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            def put(name, data):
                info = zipfile.ZipInfo(name, (2026, 12, 2, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = 0o100644 << 16
                archive.writestr(info, data)
            put("takt-project.json", (PROJECT / "takt-project.json").read_bytes())
            for file in manifest["files"]:
                put("src/" + file["name"], (PROJECT / file["name"]).read_bytes())
            for file in sorted(generated.rglob("*")):
                if file.is_file():
                    put("generated/" + file.relative_to(generated).as_posix(), file.read_bytes())
        with zipfile.ZipFile(output) as archive:
            require(archive.testzip() is None, "Нарушена контрольная сумма ZIP")
            sources = [n for n in archive.namelist() if n.startswith("src/")]
            require(len(sources) == len(manifest["files"]), "Неполный ZIP")
            for file in manifest["files"]:
                require(archive.read("src/" + file["name"]) == (PROJECT / file["name"]).read_bytes(),
                        f"Потеря содержимого {file['name']}")
        # Тот же владелец формата, что у сервиса импорта; никакой сетевой записи.
        imported = run([SIM, "project", output]).stdout
        directory = run([SIM, "project", PROJECT]).stdout
        # Отличаются только форма и корень носителя. Остальной состав и настройки равны.
        a = imported.splitlines()
        b = directory.splitlines()
        require(a[1:] == b[1:], f"Импорт ZIP изменил состав или настройки:\n{imported}\n{directory}")
        run([SIM, "export", output, "--format", "svg", "--view", "run",
             "--sheet", "MovementController", "-o", work / "imported-run"])
    print(f"Архив: {output}\nSHA-256: {hashlib.sha256(output.read_bytes()).hexdigest()}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "target/stacker-project.zip")
    args = parser.parse_args()
    try:
        build(args.output.resolve())
    except (RuntimeError, OSError, ValueError, KeyError) as error:
        parser.exit(1, f"Ошибка: {error}\n")


if __name__ == "__main__":
    main()
