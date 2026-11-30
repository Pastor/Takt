"""Проверяет новые замечания полного текста изменённых документов против базы."""
from collections import Counter
import importlib.util
from pathlib import Path
import re
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(root / "scripts"))
spec = importlib.util.spec_from_file_location("style", root / "scripts/check-docs-style.py")
style = importlib.util.module_from_spec(spec)
spec.loader.exec_module(style)
base = sys.argv[1] if len(sys.argv) > 1 else "v2"


def git(*args):
    return subprocess.check_output(["git", "-C", str(root), *args])


def findings(path, name):
    return Counter(re.sub(r":\d+: ", ": ", issue, count=1)
                   for issue in style.check(path, name))


names = set()
for args in [("diff", "--name-only", base), ("diff", "--name-only", "HEAD"),
             ("diff", "--cached", "--name-only"),
             ("ls-files", "--others", "--exclude-standard")]:
    names.update(git(*args).decode().splitlines())

new_count = 0
with tempfile.TemporaryDirectory() as directory:
    old = Path(directory) / "before.md"
    staged = Path(directory) / "staged.md"
    for name in sorted(names):
        path = root / name
        if not path.is_file() or path.suffix not in style.SUFFIXES:
            continue
        exists = subprocess.run(["git", "-C", str(root), "cat-file", "-e",
                                 f"{base}:{name}"], capture_output=True).returncode == 0
        old.write_bytes(git("show", f"{base}:{name}") if exists else b"")
        before, after = findings(old, name), findings(path, name)
        added = after - before
        count = sum(added.values())
        new_count += count
        print(f"{name}: baseline={sum(before.values())}, current={sum(after.values())}, new={count}")
        for issue, repeats in added.items():
            print(f"  {repeats} × {issue}")
        index = subprocess.run(["git", "-C", str(root), "show", f":{name}"],
                               capture_output=True)
        if index.returncode == 0 and index.stdout != path.read_bytes():
            staged.write_bytes(index.stdout)
            index_issues = findings(staged, name)
            added = index_issues - before
            count = sum(added.values())
            new_count += count
            print(f"  staged: current={sum(index_issues.values())}, new={count}")
            for issue, repeats in added.items():
                print(f"  {repeats} × {issue}")
print(f"New findings: {new_count}")
sys.exit(bool(new_count))
