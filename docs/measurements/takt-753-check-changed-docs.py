#!/usr/bin/env python3
"""Проверяет целиком изменённые документы, включая staged и untracked."""
import argparse
from collections import Counter
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT, text=True).splitlines()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', default='ff960ee0')
    args = parser.parse_args()
    spec = importlib.util.spec_from_file_location('docs_style', ROOT / 'scripts/check-docs-style.py')
    style = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(style)
    allowed = style.load_baseline(ROOT)
    paths = set(git('diff', '--name-only', args.base))
    paths.update(git('diff', '--name-only', 'HEAD'))
    paths.update(git('diff', '--cached', '--name-only'))
    paths.update(git('ls-files', '--others', '--exclude-standard'))
    checked, new, existing = [], [], []

    def findings(path, rel):
        return Counter(re.sub(r':\d+:', ':LINE:', item)
                       for item in style.check(path, rel)
                       if f'{rel} {item.split()[0]}' not in allowed)

    with tempfile.TemporaryDirectory() as tmp:
        old = Path(tmp) / 'before'
        for rel in sorted(paths):
            path = ROOT / rel
            if not path.is_file() or path.suffix not in style.SUFFIXES:
                continue
            before = subprocess.run(['git', 'show', f'{args.base}:{rel}'], cwd=ROOT,
                                    capture_output=True)
            old.write_bytes(before.stdout if before.returncode == 0 else b'')
            current, previous = findings(path, rel), findings(old, rel)
            checked.append(rel)
            new.extend((current - previous).elements())
            existing.extend((current & previous).elements())
    report = {'base': args.base, 'selection': 'base diff + HEAD diff + staged + untracked',
              'checked': checked, 'new': new, 'existing': existing}
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return int(not checked or bool(new))


if __name__ == '__main__':
    raise SystemExit(main())
