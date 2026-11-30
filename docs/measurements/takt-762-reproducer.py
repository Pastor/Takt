#!/usr/bin/env python3
"""Контроль TAKT-762: настоящий старый base и архивный --root без Git."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
CHECK = ROOT / 'scripts/check-target-capabilities.py'
OLD = 'c8394d88a26a3c474ad4a6ff6c9ad6460689487c'
MISSING = {
    'clock_profile_tick_timer_matches_sv',
    'clock_profile_every_enable_entry_matches_sv',
    'clock_entry_preserves_phase_with_skipped_deadlines',
    'clock_entry_start_named_end_has_zero_initial_elapsed',
}


def main():
    data = json.loads((ROOT / 'docs/target-capabilities.json').read_text())
    paths = {'docs/target-capabilities.json', 'takt-lang/src/compile.rs',
             'docs/diagnostics/README.md', 'README.md',
             'book/src/14-targets/capabilities.typ', 'book/src/14-targets/index.typ',
             'book/src/introduction.typ', 'book/src/01-overview/index.typ'}
    for row in data['rows']:
        paths.update(ev['path'] for ev in row['evidence'])
        paths.update(ex['fixture'] for ex in row['examples'] if 'fixture' in ex)
    with tempfile.TemporaryDirectory(prefix='takt-762-') as tmp:
        tree = Path(tmp) / 'tree'
        subprocess.run(['git', 'clone', '--shared', '--no-checkout', str(ROOT), str(tree)],
                       check=True, capture_output=True, text=True)
        for name in paths:
            dst = tree / name
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, dst)

        def run(flags, expected):
            result = subprocess.run([sys.executable, str(CHECK), '--root', str(tree), *flags],
                                    capture_output=True, text=True, timeout=60)
            assert result.returncode == expected, result.stdout + result.stderr
            return result.stdout

        run(['--check-git'], 0)
        data['base'] = OLD
        (tree / 'docs/target-capabilities.json').write_text(json.dumps(data))
        run(['--write'], 0)
        publications = [tree / 'README.md', tree / 'book/src/14-targets/capabilities.typ']
        before = [p.read_bytes() for p in publications]
        for flags in [[], ['--write'], ['--self-test'], ['--probe', str(tree / 'missing-taktc')]]:
            output = run(['--check-git', *flags], 1)
            failures = [line for line in output.splitlines() if 'Git-свидетельство отсутствует' in line]
            assert len(failures) == 4, output
            assert all(any(symbol in line for line in failures) for symbol in MISSING), output
            assert before == [p.read_bytes() for p in publications], 'отказ изменил публикации'
            print(f'Старый base: {flags}: exit=1, ровно 4 отсутствия; публикации сохранены')
        shutil.rmtree(tree / '.git')
        for flags in [[], ['--write'], ['--self-test']]:
            run(flags, 0)
            print(f'Архив без Git: {flags}: exit=0')
        run(['--check-git'], 1)
        print('Архив с --check-git: exit=1')
    print('Контроль TAKT-762 пройден')


if __name__ == '__main__':
    main()
