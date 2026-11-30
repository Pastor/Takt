#!/usr/bin/env python3
"""Проверяет совпадение четырёх отсчётов SV/SV-MMIO с эталоном."""
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
TAKTC = Path(os.environ.get('TAKTC', ROOT / 'target/precheck/debug/taktc')).resolve()
SIM = Path(os.environ.get('TAKT_SIM', ROOT / 'target/precheck/debug/takt-sim')).resolve()


def run(command, **kwargs):
    result = subprocess.run(command, capture_output=True, text=True, check=True, **kwargs)
    return result.stdout


def main():
    reference = run([str(SIM), str(HERE / 'scenario.takt'), '-s',
                     str(HERE / 'scenario.json'), '--tick-hz', '1000', '-n', '4'])
    expected = [int(v) for v in re.findall(r'out:result=(\d+)', reference)]
    assert expected == [0, 0, 0, 1], reference
    with tempfile.TemporaryDirectory(prefix='takt751-equivalence-') as tmp:
        for target in ['sv', 'sv-mmio']:
            output = run(['bash', str(HERE / 'reproduce.sh'), str(Path(tmp) / target)],
                         env={**os.environ, 'TAKTC': str(TAKTC), 'TARGET': target})
            actual = [int(v) for v in re.findall(r'TICK \d+ .*result=(\d+)', output)]
            assert actual == expected, f'{target}: эталон={expected}, цель={actual}\n{output}'
            print(f'{target}: эталон={expected}, цель={actual}, все четыре отсчёта совпали')
    print('SV и SV-MMIO совпали с эталоном на исходном сценарии.')


if __name__ == '__main__':
    main()
