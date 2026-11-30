#!/usr/bin/env python3
"""Сверяет границы тактового таймера через CLI, C/Rust/MatIEC/Verilator."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
SIM = Path(os.environ.get('TAKT_SIM', ROOT / 'target/precheck/debug/takt-sim')).resolve()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ticks', type=int, nargs='+', default=[0, 1, 2, 3, 255, 256])
    parser.add_argument('--output', type=Path, help='новый каталог для исходников и полных отчётов')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='takt751-controls-') as tmp:
        work = Path(tmp) if args.output is None else args.output.resolve()
        if args.output is not None:
            work.mkdir()
        failures = []
        for ticks in args.ticks:
            for nested in [False, True]:
                body = (f'out result: bit; start Waiting {{ ref Done: after {ticks}t; }} '
                        'state Done { always { result := 1; } ref Done; }')
                source = ('clock 1kHz; ' + body if not nested else
                          'clock 1kHz; model Child { ' + body + ' } '
                          'model Host { start Idle { ref Work; } '
                          'state Work = Child { next Stop; } state Stop { ref Stop; } } '
                          'start Main = Host;')
                case = work / f'ticks-{ticks}-nested-{nested}'
                case.mkdir()
                model, scenario = case / 'model.takt', case / 'scenario.json'
                model.write_text(source)
                scenario.write_text(json.dumps([{}] * (ticks + 8)))
                command = [str(SIM), 'compare-scenario', str(model), '-s', str(scenario),
                           '--target', 'c,rust,st,sv', '--tick-hz', '1000', '-o', str(case / 'run')]
                result = subprocess.run(command, capture_output=True, text=True)
                if result.returncode != 0:
                    failures.append((ticks, nested, result.returncode, result.stdout, result.stderr))
                outcomes = json.loads((case / 'run/report.json').read_text())
                assert {row['target'] for row in outcomes} == {'c', 'rust', 'st', 'sv'}
                statuses = ', '.join(f"{row['target']}={row['status']}" for row in outcomes)
                print(f'after {ticks}t, nested={nested}, {ticks + 8} тактов: {statuses}', flush=True)
        for ticks, nested, code, stdout, stderr in failures:
            print(f'after {ticks}t, nested={nested}, exit={code}:\n{stdout}\n{stderr}', flush=True)
        assert not failures, 'Контроль содержит расхождения или отказы; см. отчёты выше.'


if __name__ == '__main__':
    main()
