"""Локальная проверка контрактов и прежнего ключа версии настоящих CLI."""
import json
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parents[3]
for tool in ("taktc", "takt-sim", "takt-lsp"):
    executable = root / "target/precheck/debug" / tool
    result = subprocess.run([str(executable), "--capabilities"], capture_output=True, text=True, timeout=4)
    assert result.returncode == 0, result.stderr
    value = json.loads(result.stdout)
    assert value["tool"] == tool and value["contract"] == 1
    print(tool, "--capabilities", result.returncode, result.stdout.strip())
    result = subprocess.run([str(executable), "--version"], capture_output=True, text=True, timeout=4)
    assert result.returncode == 0 and result.stdout.strip(), result.stderr
    print(tool, "--version", result.returncode, repr(result.stdout.strip()))
