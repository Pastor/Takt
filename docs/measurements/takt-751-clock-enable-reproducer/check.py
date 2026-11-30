#!/usr/bin/env python3
"""Требует совпадения every после входа; известный отдельный дефект даёт код 1."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
TAKTC = Path(os.environ.get('TAKTC', ROOT / 'target/precheck/debug/taktc')).resolve()


def run(command, **kwargs):
    result = subprocess.run(command, capture_output=True, text=True, **kwargs)
    assert result.returncode == 0, f'{command}\n{result.stdout}\n{result.stderr}'
    return result.stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, help='новый каталог полных отчётов')
    args = parser.parse_args()
    expected = json.loads((HERE / 'expected.json').read_text())
    assert len(expected) == 54
    failures = []
    with tempfile.TemporaryDirectory(prefix='takt751-clock-entry-') as tmp:
        work = Path(tmp) if args.output is None else args.output.resolve()
        if args.output is not None:
            work.mkdir()
        for target in ['sv', 'sv-mmio']:
            for form in ['case', 'table']:
                output = work / f'{target}-{form}'
                output.mkdir()
                command = [str(TAKTC), 'compile', str(HERE / 'ticks.takt'), '--target', target,
                           '-o', str(output)]
                if form == 'table':
                    command.append('--fsm=table')
                run(command)
                (output / 'tb.sv').write_bytes((HERE / 'tb.sv').read_bytes())
                run(['verilator', '--binary', '-j', '2', '--timing', '--assert', '-Wno-fatal',
                     '--top-module', 'tb', 'ticks.sv', 'tb.sv', '-o', 'driver'], cwd=output)
                trace = run([str(output / 'obj_dir/driver')])
                actual = [[int(a), int(b)] for a, b in re.findall(r'^TICK (\d+) (\d+)$', trace, re.M)]
                (output / 'actual.json').write_text(json.dumps(actual, indent=2))
                assert len(actual) == len(expected)
                difference = next((i for i, (a, b) in enumerate(zip(actual, expected)) if a != b), None)
                if difference is not None:
                    failures.append([target, form, difference, actual[difference], expected[difference]])
                print(f'{target}/{form}: first={difference}, actual={None if difference is None else actual[difference]}, expected={None if difference is None else expected[difference]}', flush=True)
        (work / 'report.json').write_text(json.dumps(failures, indent=2))
        assert not failures, 'Есть расхождения; код 1 означает отсутствие эквивалентности.'


if __name__ == '__main__':
    main()
