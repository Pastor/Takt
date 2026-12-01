#!/usr/bin/env python3
"""Exercise the real palette gate in an isolated copy, never approved files."""
import copy
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
ASSET = Path('editor/syntax-palettes.json')
REFERENCE = Path('docs/measurements/takt-769/palettes.json')


def main():
    with tempfile.TemporaryDirectory(prefix='takt-palette-gate-') as work:
        root = Path(work)
        (root / 'scripts').mkdir()
        for name in ('check-syntax-palettes.py', 'gatelib.py'):
            shutil.copyfile(ROOT / 'scripts' / name, root / 'scripts' / name)
        originals = {path: (ROOT / path).read_text() for path in (ASSET, REFERENCE)}

        def run(label, expected, diagnostic):
            result = subprocess.run(
                [sys.executable, str(root / 'scripts/check-syntax-palettes.py')],
                capture_output=True, text=True,
            )
            output = result.stdout + result.stderr
            if result.returncode != expected or diagnostic not in output:
                sys.exit(f'FAIL {label}: exit {result.returncode}, expected {expected}; {output}')
            print(f'PASS {label}: exit {result.returncode}')
            return output

        def restore():
            for path, text in originals.items():
                (root / path).parent.mkdir(parents=True, exist_ok=True)
                (root / path).write_text(text)

        restore()
        output = run('approved/default c/72 contrasts', 0, '72 contrasts')
        for fragment in ('разобрано 3', 'разобрано 72'):
            if output.count(fragment) != 2:
                sys.exit(f'FAIL parsed input counts: {fragment!r}; {output}')
        for path in (ASSET, REFERENCE):
            for mutation in ('missing', 'empty', 'broken', 'no palettes'):
                restore()
                target = root / path
                if mutation == 'missing':
                    target.unlink()
                elif mutation == 'empty':
                    target.write_text('')
                elif mutation == 'broken':
                    target.write_text('{')
                else:
                    value = json.loads(originals[path])
                    if path == ASSET:
                        value['palettes'] = []
                    else:
                        value = []
                    target.write_text(json.dumps(value))
                run(f'{path}: {mutation}', 1, str(target))
        restore()
        asset = json.loads(originals[ASSET])
        changed = copy.deepcopy(asset)
        # Another valid, high-contrast color: exact approval must still reject it.
        changed['palettes'][0]['light']['keyword'] = '#000000'
        (root / ASSET).write_text(json.dumps(changed))
        run('changed approved color', 1, 'approved colors/metadata changed')
        restore()
        print('Self-test: approved input and 9 negative controls passed.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
