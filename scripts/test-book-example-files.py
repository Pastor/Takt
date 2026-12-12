#!/usr/bin/env python3
"""Контроль выбора библиотек в обеих проверках книги настоящими CLI.

Каждое дерево содержит рабочий соседний пример: ошибку отдельного файла
нельзя скрыть общим ненулевым числом проверенных файлов или пар целей.
"""

import os
import subprocess
import sys
import tempfile
from pathlib import Path


SCRIPTS = Path(__file__).resolve().parent


def selected_tool(name, variable):
    result = subprocess.run(
        [str(SCRIPTS / "target-dir.sh"), "--tool", name, os.environ.get(variable, "")],
        text=True, capture_output=True, check=False,
    )
    if result.returncode:
        sys.exit(result.stderr.strip())
    return result.stdout.rstrip("\n")


COMPILER = selected_tool("taktc", "TAKTC")
SIMULATOR = selected_tool("takt-sim", "TAKT_SIM")
LIBRARY = "model M { start Run {} }\n"
RUNNABLE = "start Run {}\n"


def invoke(command, env):
    return subprocess.run(command, env=env, text=True, capture_output=True, check=False)


def check_case(directory, name, files, libraries=(), succeeds=True):
    root = directory / name
    for relative, text in {"neighbor.takt": RUNNABLE, **files}.items():
        source = root / "book/src" / relative
        source.parent.mkdir(parents=True, exist_ok=True)
        source.write_text(text)
    env = {**os.environ, "TAKTC": COMPILER, "TAKT_SIM": SIMULATOR,
           "BE_ROOT": str(root), "BT_ROOT": str(root)}
    manifest = invoke([sys.executable, str(SCRIPTS / "book-example-files.py"),
                       str(root), COMPILER], env)
    if manifest.returncode == 0:
        actual = {str(Path(line.split("\t")[1]).relative_to(root / "book/src"))
                  for line in manifest.stdout.splitlines() if line.startswith("library\t")}
        if actual != set(libraries):
            raise AssertionError(f"{name}: библиотеки {actual}, ожидались {set(libraries)}")
    elif succeeds:
        raise AssertionError(f"{name}: отказ списка\n{manifest.stderr}")

    for script in ("check-book-examples.sh", "check-book-targets.sh"):
        result = invoke(["sh", str(SCRIPTS / script)], env)
        if (result.returncode == 0) != succeeds:
            raise AssertionError(f"{name}, {script}: статус {result.returncode}\n"
                                 f"{result.stdout}{result.stderr}")
    print(f"  OK: {name} — обе проверки")


def main():
    for tool in (COMPILER, SIMULATOR):
        if not os.access(tool, os.X_OK):
            sys.exit(f"test-book-example-files: не найден инструмент {tool}")
    try:
        with tempfile.TemporaryDirectory(prefix="takt-book-files-") as temporary:
            directory = Path(temporary).resolve()
            check_case(directory, "selective", {
                "lib.takt": LIBRARY,
                "app.takt": 'import {M as Selected} from "lib.takt"; start Main = Selected;\n',
            }, ["lib.takt"])
            check_case(directory, "whole with spaces", {
                "lib.takt": LIBRARY,
                "app.takt": 'import "lib.takt"; start Main = M;\n',
            }, ["lib.takt"])
            check_case(directory, "contextual-from", {
                "from.takt": "const from: u8 := 1;\n",
                "app.takt": 'import {from as limit} from "from.takt"; '
                            'var seen: u8 := 0; start Run { always { seen := limit; } }\n',
                "bare.takt": "import from; var seen: u8 := 0; "
                             "start Run { always { seen := from; } }\n",
            }, ["from.takt"])
            check_case(directory, "unicode-prefix-name", {
                "unicode_lib.takt": LIBRARY,
                "app.takt": "import unicode_lib; start Main = M;\n",
            }, ["unicode_lib.takt"])
            for name, directive in (
                ("plain-alias", 'import "lib.takt" as Device;'),
                ("global-alias", 'import * as Device from "lib.takt";'),
            ):
                check_case(directory, name, {
                    "lib.takt": LIBRARY,
                    "app.takt": directive + " start Main = M;\n",
                }, ["lib.takt"])
            check_case(directory, "transitive-relative-named", {
                "lib/deep.takt": LIBRARY,
                "lib/middle.takt": 'import {M} from "./deep.takt";\n',
                "app.takt": 'import {M} from lib::middle; start Main = M;\n',
                "other/deep.takt": RUNNABLE,
            }, ["lib/deep.takt", "lib/middle.takt"])
            check_case(directory, "imported-runnable", {
                "lib.takt": RUNNABLE,
                "app.takt": 'import "lib.takt"; start Main = Lib;\n',
            })
            check_case(directory, "basename-collision", {
                "used/lib.takt": LIBRARY,
                "used/app.takt": 'import "lib.takt"; start Main = M;\n',
                "unused/lib.takt": LIBRARY,
            }, ["used/lib.takt"], succeeds=False)
            for name, fake in (
                ("line-comment", '// import {M} from "lib.takt";\n'),
                ("block-comment", '/* import "lib.takt"; */\n'),
                ("string", 'start Run {} state Dormant { enter { '
                           'debug(\'import {M} from "lib.takt";\'); } }\n'),
            ):
                check_case(directory, name, {"lib.takt": LIBRARY,
                                            "app.takt": fake + RUNNABLE if name != "string" else fake},
                           succeeds=False)
            check_case(directory, "no-start-chain", {
                "lib.takt": LIBRARY,
                "middle.takt": 'import "lib.takt";\n',
            }, succeeds=False)
            check_case(directory, "standalone-no-start", {"lib.takt": LIBRARY}, succeeds=False)
            check_case(directory, "broken-runnable-with-quote", {
                "lib.takt": "start Run { always { absent := 1; } }\n",
                "app.takt": '// import {M} from "lib.takt";\n' + RUNNABLE,
            }, succeeds=False)
            check_case(directory, "broken-library", {
                "lib.takt": "model M { start Run { always { absent := 1; } } }\n",
                "app.takt": 'import "lib.takt"; start Main = M;\n',
            }, ["lib.takt"], succeeds=False)
            check_case(directory, "broken-consumer", {
                "lib.takt": LIBRARY,
                "app.takt": 'import "lib.takt"; start Main = Missing;\n',
            }, ["lib.takt"], succeeds=False)
            check_case(directory, "syntax-error", {"bad.takt": "start {\n"}, succeeds=False)
            check_case(directory, "cycle", {
                "lib.takt": 'import "middle.takt";\n' + LIBRARY,
                "middle.takt": 'import "lib.takt";\n',
                "app.takt": 'import "lib.takt"; start Main = M;\n',
            }, ["lib.takt", "middle.takt"], succeeds=False)
    except (AssertionError, OSError) as error:
        sys.exit(str(error))
    print("  Выбор библиотек книги: 19 сценариев пройдены обеими проверками.")


if __name__ == "__main__":
    main()
