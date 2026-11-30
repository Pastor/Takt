"""Audit every changed document, including staged and untracked paths."""
from collections import Counter
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[3]
evidence = Path(__file__).resolve().parent
base = sys.argv[1] if len(sys.argv) > 1 else 'f0177c05'
sys.path.insert(0, str(root / 'scripts'))
spec = importlib.util.spec_from_file_location('docs_style', root / 'scripts/check-docs-style.py')
style = importlib.util.module_from_spec(spec)
spec.loader.exec_module(style)


def git(*args):
    return subprocess.run(['git', *args], cwd=root, capture_output=True, check=True).stdout


sources = {}
for label, args in [
    ('base_to_working', ['diff', '--name-only', '-z', base]),
    ('head_to_working', ['diff', '--name-only', '-z', 'HEAD']),
    ('staged', ['diff', '--cached', '--name-only', '-z']),
    ('untracked', ['ls-files', '--others', '--exclude-standard', '-z']),
]:
    sources[label] = sorted(name for name in git(*args).decode().split('\0') if name)
files = sorted(set().union(*map(set, sources.values())))
results = []
for name in files:
    path = root / name
    if path.suffix not in style.SUFFIXES or not path.is_file():
        continue
    current = style.check(path, name)
    previous = subprocess.run(['git', 'show', f'{base}:{name}'], cwd=root, capture_output=True)
    old = []
    if previous.returncode == 0:
        with tempfile.TemporaryDirectory(prefix='takt750-style-') as directory:
            original = Path(directory) / 'original.md'
            original.write_bytes(previous.stdout)
            old = style.check(original, name)
    new = list((Counter(current) - Counter(old)).elements())
    results.append({'file': name, 'findings': current, 'base_findings': old, 'new_findings': new})
with (evidence / 'docs-full.log').open('w') as log:
    full = subprocess.run(['python3', str(root / 'scripts/check-docs-style.py')], cwd=root,
                          stdout=log, stderr=subprocess.STDOUT)
new_count = sum(len(item['new_findings']) for item in results)
report = {'base': base, 'head': git('rev-parse', 'HEAD').decode().strip(),
          'sources': sources, 'documents': results, 'new_findings': new_count,
          'full_check_exit': full.returncode,
          'full_D3_count': (evidence / 'docs-full.log').read_text().count('\n  D3 ')}
(evidence / 'docs-audit.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(f'Documents: {len(results)}; new findings: {new_count}; full check exit: {full.returncode}')
for item in results:
    print(item['file'], 'current=', len(item['findings']), 'base=', len(item['base_findings']),
          'new=', len(item['new_findings']))
raise SystemExit(1 if new_count else 0)
