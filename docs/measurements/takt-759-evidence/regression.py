from pathlib import Path
import os, subprocess, sys
root = Path.cwd()
target = Path(os.environ.get('CARGO_TARGET_DIR', root / 'target/takt-759')).resolve()
assert not target.exists(), 'regression requires a fresh target'
env = dict(os.environ, PRECHECK_STRICT='1', CARGO_TARGET_DIR=str(target), PRECHECK_TARGET_DIR=str(target), CARGO_BUILD_JOBS='2', MAKEFLAGS='-j2', CARGO_INCREMENTAL='0', TAKTC=str(target/'debug/taktc'))
names = ['test-check-generated-comments.sh', 'check-generated-comments.py']
for name in names:
    run = subprocess.run([str(root/'scripts'/name)], env=env, capture_output=True, text=True)
    print(f'BEFORE BUILD {name}: rc={run.returncode}\n{run.stdout}{run.stderr}', flush=True)
    assert run.returncode == 1 and 'компилятор не собран' in run.stdout
s = (root/'scripts/precheck.sh').read_text()
lines = [l for l in s.splitlines() if l == '$CARGO_CMD build --all-features --bin taktc --bin takt-sim --bin takt-lsp' or any(l.endswith('/'+n+'"') for n in names)]
assert len(lines)==3, lines
assert lines[0].startswith('$CARGO_CMD build '), 'CLI consumer before build'
assert 'test-check-generated-comments.sh' in lines[1] and 'check-generated-comments.py' in lines[2]
# Exact selected commands in their real precheck order; no cargo/checker stubs.
script = 'set -euo pipefail\nCARGO_CMD=cargo\n' + '\n'.join(lines) + '\n'
print('ACTUAL PRECHECK COMMANDS:\n'+script, flush=True)
run = subprocess.run(['bash','-c',script,str(root/'scripts/precheck.sh')], env=env)
print(f'REAL SELECTED SEQUENCE: rc={run.returncode}', flush=True)
sys.exit(run.returncode)
