#!/usr/bin/env python3
"""Проверяет выбранный каталог CLI настоящими запусками проверки диагностик."""

import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile


def main():
    binary = Path(sys.argv[1]).resolve()
    corpus = Path(sys.argv[2]).resolve()
    source = Path(__file__).resolve().parent
    with tempfile.TemporaryDirectory(prefix="takt-diagnostic-target-") as temporary:
        root = Path(temporary) / "tree"
        scripts = root / "scripts"
        scripts.mkdir(parents=True)
        for name in ("check-diagnostic-quality.py", "target-dir.sh", "gatelib.py"):
            shutil.copy2(source / name, scripts / name)
        selected = root / "selected.marker"
        stale = root / "stale.marker"

        def compiler(path, marker):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(
                "#!/usr/bin/env python3\n"
                "import os\nfrom pathlib import Path\nimport sys\n"
                f"Path({str(marker)!r}).touch()\n"
                f"os.execv({str(binary)!r}, [{str(binary)!r}, *sys.argv[1:]])\n",
                encoding="utf-8",
            )
            path.chmod(0o755)

        # Старый поиск принял бы этот CLI: он тоже исполняет настоящий компилятор.
        compiler(root / "target/debug/taktc", stale)
        compiler(root / "target/precheck/debug/taktc", stale)
        base = dict(os.environ)
        base.pop("CARGO_TARGET_DIR", None)
        base["TAKT_DIAG_CORPUS"] = str(corpus)

        def check(label, target=None, missing=False):
            selected.unlink(missing_ok=True)
            stale.unlink(missing_ok=True)
            env = dict(base)
            if target is not None:
                env["CARGO_TARGET_DIR"] = target
            run = subprocess.run(
                [sys.executable, str(scripts / "check-diagnostic-quality.py"), "--emit-reached"],
                cwd=temporary,
                env=env,
                capture_output=True,
                text=True,
            )
            if missing:
                assert run.returncode != 0, (label, run.stdout, run.stderr)
                assert "бинарник taktc не собран" in run.stdout, (label, run.stdout)
                assert not selected.exists() and not stale.exists(), label
            else:
                assert run.returncode == 0, (label, run.stdout, run.stderr)
                assert "SE-004" in run.stdout.splitlines(), (label, run.stdout)
                assert selected.exists() and not stale.exists(), label
            print(f"  OK: каталог CLI — {label}")

        # Пробелы и метасимволы остаются частью пути, а не командой оболочки.
        absolute = root / "absolute target $(not-a-command)"
        compiler(absolute / "debug/taktc", selected)
        check("абсолютный override с пробелами", str(absolute))
        relative = "relative target with spaces"
        compiler(root / relative / "debug/taktc", selected)
        check("относительный override от корня проекта", relative)

        config = root / ".cargo/config.toml"
        config.parent.mkdir()
        config.write_text('[build]\ntarget-dir = "configured target"\n', encoding="utf-8")
        compiler(root / "configured target/debug/taktc", stale)
        check("override сильнее конфигурации", str(absolute))
        compiler(root / "configured target/debug/taktc", selected)
        check("каталог из конфигурации")
        check("отсутствующий override не подменяется старым CLI", "missing target", missing=True)
        disabled = root / "disabled target/debug/taktc"
        compiler(disabled, selected)
        disabled.chmod(0o644)
        check("неисполняемый override не подменяется старым CLI", "disabled target", missing=True)
        config.write_text(f'[build]\ntarget-dir = "{absolute}"\n', encoding="utf-8")
        check("абсолютный каталог из конфигурации")
        config.unlink()
        compiler(root / "target/debug/taktc", selected)
        check("каталог Cargo по умолчанию")


if __name__ == "__main__":
    main()
