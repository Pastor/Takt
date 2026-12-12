#!/usr/bin/env python3
"""Проверяет флаговые варианты корпуса настоящим CLI и мутацией границы API."""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile


def main():
    binary = Path(sys.argv[1]).resolve()
    source = Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory(prefix="takt-diagnostic-modes-") as temporary:
        root = Path(temporary)
        scripts = root / "scripts"
        scripts.mkdir()
        for name in ("check-diagnostic-quality.py", "target-dir.sh", "gatelib.py"):
            shutil.copy2(source / name, scripts / name)
        registry = root / "docs/diagnostics/README.md"
        registry.parent.mkdir(parents=True)
        shutil.copy2(source.parent / "docs/diagnostics/README.md", registry)
        corpus = root / "corpus"
        corpus.mkdir()
        model = corpus / "carrier.takt"
        model.write_text(
            "in value: u64; out result: u64; "
            "start Run { always { result := value; } }\n",
            encoding="utf-8",
        )
        metadata = model.with_suffix(".diagnostic.json")
        positions, coverage = root / "positions", root / "coverage"
        positions.write_text("", encoding="utf-8")
        coverage.write_text("", encoding="utf-8")
        env = {
            **os.environ,
            "CARGO_TARGET_DIR": str(binary.parent.parent),
            "TAKT_DIAG_CORPUS": str(corpus),
            "TAKT_DIAG_POSITION_DEBT": str(positions),
            "TAKT_DIAG_COVERAGE_DEBT": str(coverage),
        }

        def check(*args, environment=env):
            return subprocess.run(
                [sys.executable, str(scripts / "check-diagnostic-quality.py"), *args],
                cwd=root,
                env=environment,
                capture_output=True,
                text=True,
            )

        plain = check("--emit-reached")
        assert plain.returncode == 0, plain.stdout + plain.stderr
        assert "CC-027" not in plain.stdout, plain.stdout
        metadata.write_text(json.dumps({"modes": ["simintech"]}), encoding="utf-8")
        flagged = check("--emit-reached")
        assert flagged.returncode == 0, flagged.stdout + flagged.stderr
        assert "CC-027" in flagged.stdout.splitlines(), flagged.stdout
        assert "CC-026" not in flagged.stdout.splitlines(), flagged.stdout
        print("  OK: флаговый режим достигает CC-027, обычная матрица его не даёт")

        supported = root / "supported.takt"
        supported.write_text(model.read_text().replace("u64", "i32"), encoding="utf-8")
        for path, flags in ((model, []), (supported, ["--simintech"])):
            result = subprocess.run(
                [str(binary), "compile", "-t", "c", *flags, str(path), "-o", str(root / "out")],
                capture_output=True,
                text=True,
            )
            assert result.returncode == 0, result.stderr
        print("  OK: обычный u64 и поддержанный DLL-порт успешно компилируются")

        bad_values = (
            {"modes": ["--output=/arbitrary/path"]},
            {"modes": ["simintech", "simintech"]},
            {"args": ["--simintech"]},
            {"modes": [7]},
        )
        for value in bad_values:
            metadata.write_text(json.dumps(value), encoding="utf-8")
            result = check("--emit-reached")
            assert result.returncode != 0 and "неверные варианты корпуса" in result.stdout
        metadata.write_text("{" + " " * 4096, encoding="utf-8")
        result = check("--emit-reached")
        assert result.returncode != 0 and "4096" in result.stdout
        print("  OK: неизвестные аргументы, повторы и неверные метаданные отвергаются")

        # Мутация границы процесса: CLI печатает библиотечный код.
        # Настоящий компилятор продолжает исполняться, его ответы не подменяются.
        metadata.unlink()
        seen = set(plain.stdout.splitlines())
        codes = set(re.findall(r"`([A-Z]{2,3}-\d{3})`", registry.read_text()))
        coverage.write_text(
            "".join(f"{code} # сторож\n" for code in sorted(codes - seen)), encoding="utf-8"
        )
        wrapper = root / "mutant/debug/taktc"
        wrapper.parent.mkdir(parents=True)
        wrapper.write_text(
            "#!/usr/bin/env python3\n"
            "import os, sys\n"
            "print('Ошибка компиляции [CC-026]: проверка границы библиотечного API', file=sys.stderr)\n"
            f"os.execv({str(binary)!r}, [{str(binary)!r}, *sys.argv[1:]])\n",
            encoding="utf-8",
        )
        wrapper.chmod(0o755)
        result = check(environment={**env, "CARGO_TARGET_DIR": str(wrapper.parent.parent)})
        assert result.returncode != 0, result.stdout + result.stderr
        assert "D5 CC-026: записан как библиотечный" in result.stdout, result.stdout
        print("  OK: появление библиотечного кода в CLI делает исключение протухшим")


if __name__ == "__main__":
    main()
