#!/usr/bin/env python3
"""Проверяет пути CLI/sim запусками проверок книги и их мутаций."""

import os
import re
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


SELFTESTS = (
    "test-book-generated.sh",
    "test-book-targets.sh",
    "test-book-diagnostic-examples.sh",
    "test-book-chapter-examples.sh",
    "test-book-traces.sh",
    "test-readme-commands.sh",
    "test-book-example-files.py",
)
CHECKS = (
    ("check-book-generated.sh", "BG_ROOT"),
    ("check-book-targets.sh", "BT_ROOT"),
    ("check-readme-commands.sh", "RC_ROOT"),
    ("check-book-examples.sh", "BE_ROOT"),
)


def main():
    if len(sys.argv) != 3:
        raise SystemExit("usage: test-book-tool-paths.py TAKTC TAKT_SIM")
    binaries = {
        name: Path(path).resolve()
        for name, path in zip(("taktc", "takt-sim"), sys.argv[1:])
    }
    source = Path(__file__).resolve().parent.parent
    with tempfile.TemporaryDirectory(prefix="takt-book-tools-") as temporary:
        root = Path(temporary) / "tree"
        shutil.copytree(source / "scripts", root / "scripts")
        shutil.copytree(source / "book/src", root / "book/src")
        shutil.copy2(source / "README.md", root / "README.md")
        (root / "examples/generated/rust").mkdir(parents=True)
        for pattern in ("*.takt", "*.map", "generated/rust/Cargo.toml"):
            for item in (source / "examples").glob(pattern):
                shutil.copy2(
                    item, root / "examples" / item.relative_to(source / "examples")
                )
        selected = root / "selected.marker"
        stale = root / "stale.marker"

        def tools(directory, marker):
            for name, binary in binaries.items():
                path = directory / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(
                    "#!/usr/bin/env python3\n"
                    "import os\nfrom pathlib import Path\nimport sys\n"
                    f"Path({str(marker)!r}).touch()\n"
                    f"os.execv({str(binary)!r}, [{str(binary)!r}, *sys.argv[1:]])\n",
                    encoding="utf-8",
                )
                path.chmod(0o755)

        tools(root / "target/debug", stale)
        tools(root / "target/precheck/debug", stale)
        absolute = root / "chosen target $(not-a-command) 'quoted'; spaced"
        relative = "relative target with spaces"
        tools(absolute / "debug", selected)
        tools(root / relative / "debug", selected)
        config = root / ".cargo/config.toml"
        config.parent.mkdir()
        config.write_text(
            '[build]\ntarget-dir = "configured target"\n', encoding="utf-8"
        )
        tools(root / "configured target/debug", selected)
        corpus = root / "corpus"
        examples = corpus / "book/src/probe/examples"
        examples.mkdir(parents=True)
        probe = examples / "probe.takt"
        probe.write_text(
            "out value: u8 at 0x100;\n"
            "start Run { always { value := 1; } ref Run; }\n"
        )
        generated = examples.parent / "generated/c"
        generated.mkdir(parents=True)
        subprocess.run(
            [str(binaries["taktc"]), "compile", str(probe), "-t", "c", "-o", str(generated)],
            check=True, capture_output=True,
        )
        (corpus / "README.md").write_text(
            "```sh\ntaktc compile book/src/probe/examples/probe.takt -t c\n```\n"
        )
        base = dict(os.environ)
        for key in (
            "TAKTC", "TAKT_SIM", "CARGO_TARGET_DIR", "BG_ROOT", "BT_ROOT",
            "BCE_ROOT", "BDE_ROOT", "BTR_ROOT", "RC_ROOT", "BE_ROOT",
        ):
            base.pop(key, None)

        def check(label, target=None, explicit=None, missing=False):
            env = dict(base)
            if target is not None:
                env["CARGO_TARGET_DIR"] = target
            if explicit is not None:
                for name, variable in (("taktc", "TAKTC"), ("takt-sim", "TAKT_SIM")):
                    env[variable] = str(Path(explicit) / name)
            commands = [(name, None) for name in SELFTESTS] + list(CHECKS)
            for name, corpus_variable in commands:
                selected.unlink(missing_ok=True)
                stale.unlink(missing_ok=True)
                current = dict(env)
                if corpus_variable:
                    current[corpus_variable] = str(corpus)
                run = subprocess.run(
                    [sys.executable if name.endswith(".py") else "sh",
                     str(root / "scripts" / name)], cwd=temporary,
                    env=current, capture_output=True, text=True,
                )
                detail = (label, name, run.returncode, run.stdout, run.stderr)
                if missing:
                    assert run.returncode != 0, detail
                    assert "не найден исполняемый инструмент" in run.stderr, detail
                    assert not selected.exists() and not stale.exists(), detail
                else:
                    assert run.returncode == 0, detail
                    assert selected.exists() and not stale.exists(), detail
            print(f"  OK: пути книги/README — {label}", flush=True)

        check("абсолютный каталог, пробелы и метасимволы", str(absolute))
        check("относительный каталог от корня исходников", relative)
        unchanged = subprocess.run(
            [str(root / "scripts/target-dir.sh")], cwd=temporary,
            env=dict(base, CARGO_TARGET_DIR=relative), capture_output=True, text=True,
        )
        assert unchanged.returncode == 0, unchanged
        assert unchanged.stdout == relative + "/debug\n", unchanged

        check("конфигурация")
        check("явные пути сильнее отсутствующего каталога", "missing", absolute / "debug")
        check(
            "явные пути относительно каталога вызова", "missing",
            Path("tree") / relative / "debug",
        )
        check("отсутствующий каталог не подменён старым CLI", "missing", missing=True)
        check(
            "отсутствующий явный путь не подменён выбранным CLI",
            str(absolute), "missing", missing=True,
        )
        disabled = root / "disabled/debug"
        tools(disabled, selected)
        for binary in disabled.iterdir():
            binary.chmod(0o644)
        check("неисполняемые файлы", "disabled", missing=True)
        config.unlink()
        tools(root / "target/debug", selected)
        check("умолчание Cargo")

        # Запускается точный фрагмент precheck: потомок должен получить оба пути.
        precheck = (source / "scripts/precheck.sh").read_text()
        lines = [
            line for line in precheck.splitlines()
            if re.fullmatch(
                r'(?:export )?(?:TAKTC|TAKT_SIM)="\$PRECHECK_TARGET_DIR/'
                r'debug/(?:taktc|takt-sim)"', line,
            )
        ]
        assert len(lines) == 2, lines
        env = dict(base, PRECHECK_TARGET_DIR=str(absolute))
        script = "\n".join(lines) + '\nsh -c \'"$TAKTC" version && "$TAKT_SIM" --help\'\n'
        run = subprocess.run(["sh", "-c", script], env=env, capture_output=True, text=True)
        assert run.returncode == 0, (run.stdout, run.stderr)
        print("  OK: выбранные бинарники precheck наследуются дочерним процессом")


if __name__ == "__main__":
    main()
