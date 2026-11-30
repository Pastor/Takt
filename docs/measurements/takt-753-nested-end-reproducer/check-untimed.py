#!/usr/bin/env python3
"""Требует совпадения вложенного End без таймеров; коллизия даёт код 1."""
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
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    reference = json.loads((HERE / 'untimed-reference.json').read_text())
    expected = [next(iter(frame['ports'].values()))['value'] for frame in reference]
    failures = []
    with tempfile.TemporaryDirectory(prefix='takt753-untimed-end-') as tmp:
        work = Path(tmp) if args.output is None else args.output.resolve()
        if args.output is not None:
            work.mkdir()
        for target in ['sv', 'sv-mmio']:
            for form in ['case', 'table']:
                output = work / f'{target}-{form}'
                output.mkdir()
                command = [str(TAKTC), 'compile', str(HERE / 'untimed.takt'),
                           '--target', target, '-o', str(output)]
                if form == 'table':
                    command.append('--fsm=table')
                run(command)
                driver = (HERE / 'untimed-tb.sv').read_text().replace('scenario dut', 'untimed dut')
                (output / 'driver.sv').write_text(driver)
                run(['verilator', '--binary', '-j', '2', '--timing', '--assert',
                     '-Wno-fatal', '--top-module', 'tb', 'untimed.sv', 'driver.sv',
                     '-o', 'driver'], cwd=output)
                trace = run([str(output / 'obj_dir/driver')])
                actual = [int(value) for value in re.findall(r'^TAKT \d+ (\d+)$', trace, re.M)]
                assert len(actual) == len(expected)
                difference = next((i for i, (a, b) in enumerate(zip(actual, expected)) if a != b), None)
                report = {'target': target, 'form': form, 'first': difference,
                          'actual': actual, 'expected': expected}
                (output / 'report.json').write_text(json.dumps(report, indent=2))
                if difference is not None:
                    failures.append(report)
                print(json.dumps(report), flush=True)
        (work / 'report.json').write_text(json.dumps(failures, indent=2))
        assert not failures, 'Код 1 означает отсутствие эквивалентности.'


if __name__ == '__main__':
    main()
