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
from stacker_routes import ensure_project
from verify_stacker_cycle import verify_scenarios

ROOT = Path(__file__).resolve().parent.parent
PROJECT = ensure_project(ROOT)
BINS = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "target/precheck")) / "debug"
TAKTC = BINS / "taktc"
SIM = BINS / "takt-sim"
LSP = BINS / "takt-lsp"
LIMIT_FILE = 64 * 1024
LIMIT_PROJECT = 512 * 1024
LIMIT_FILES = 64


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
    require(len(ltls) == 24 and all(p["status"] == "proven" for p in ltls), "LTL не доказаны полностью")
    require(len(guards) == 23 and all(
        p["status"] == "not_checked" and p["reason"] == "runtime_guard_not_model_checked"
        for p in guards), "Неожиданный статус runtime Guard")
    require(len(report["properties"]) == 47, "Изменился состав обязательств")
    print("LTL: 24 proven (локальная control_kripke); Guard: 23 runtime, verify их не доказывает")


def verify_address_map():
    result = run([TAKTC, "address-map", "--emit", "json", "--address-map",
                  PROJECT / "stacker.takt-map", PROJECT / "stacker.takt"])
    report = json.loads(result.stdout)
    ports = report["ports"]
    declared = set(re.findall(r"^(?:in|out)\s+(\w+):", (PROJECT / "stacker.takt").read_text(), re.M))
    require(len(ports) == 28 and {p["name"] for p in ports} == declared,
            "Карта должна покрывать все 28 портов")
    require(all(p["source"] == "external" and p["address"] is not None for p in ports),
            "Порт не назначен внешней картой")
    require(all(int(p["address"], 16) % 4 == 0 for p in ports), "Нарушено выравнивание MMIO")
    require(len({(p["address"], p["bit"]) for p in ports}) == 28, "Адреса портов совпадают")
    print("Карта адресов: 28/28 портов, все из внешней карты, 4-байтовое выравнивание")
    return result.stdout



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
        # Анимации сценариев добавляет package-stacker-gifs.py.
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
            for file in sorted((PROJECT / "resources").glob("*")):
                put("resources/" + file.name, file.read_bytes())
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
