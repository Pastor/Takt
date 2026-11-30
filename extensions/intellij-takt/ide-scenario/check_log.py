"""Reject synchronous tool probes reported by IntelliJ's process handler."""
from pathlib import Path
import sys


def has_edt_probe_error(log: Path, root: Path) -> bool:
    return ('Synchronous execution on EDT: ' + str(root) + '/') in log.read_text()


if __name__ == '__main__':
    if len(sys.argv) != 3:
        raise SystemExit('usage: check_log.py LOG SCENARIO_ROOT')
    failed = has_edt_probe_error(Path(sys.argv[1]), Path(sys.argv[2]))
    print('FAIL: synchronous tool probe on EDT' if failed else 'PASS: no synchronous tool probe on EDT')
    raise SystemExit(1 if failed else 0)
