#!/usr/bin/env python3
"""Compile/run the test-only plugin in a fresh isolated installed IDE profile."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import zipfile

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--root', type=Path, required=True)
p.add_argument('--ide', type=Path, required=True, help='IDE .app/Contents')
p.add_argument('--lsp', type=Path, required=True)
p.add_argument('--lsp-plugin', type=Path, required=True)
p.add_argument('--restart', action='store_true')
p.add_argument('--inspect', action='store_true', help='Verify native Revert/Reset in a previous B profile')
p.add_argument('--wait', action='store_true', help='Wait for this own process and return the scenario exit code')
a = p.parse_args()
root = a.root.resolve()
source = Path(__file__).resolve().parent
repo = source.parents[2]
phase = 'inspect' if a.inspect else ('restart' if a.restart else 'first')
if not (a.restart or a.inspect):
    if root.exists():
        p.error('--root must be fresh')
    for d in ['config/options', 'system', 'plugins', 'log', 'project', 'classes']:
        (root / d).mkdir(parents=True)
    with zipfile.ZipFile(source.parent / 'build/distributions/intellij-takt-0.8.0.zip') as z:
        z.extractall(root / 'plugins')
    with zipfile.ZipFile(a.lsp_plugin) as z:
        z.extractall(root / 'plugins')
    shutil.copyfile(repo / 'editor/syntax-palettes.json', root / 'syntax-palettes.json')
    shutil.copyfile(repo / 'docs/measurements/takt-769/roles.takt', root / 'project/roles.takt')
    cp = list((a.ide / 'lib').rglob('*.jar')) + list((root / 'plugins').rglob('*.jar'))
    javac = '/opt/homebrew/opt/openjdk@25/libexec/openjdk.jdk/Contents/Home/bin/javac'
    result = subprocess.run([javac, '--release', '21', '-cp', os.pathsep.join(map(str, cp)),
                             '-d', str(root / 'classes'), str(source / 'PaletteScenario.java')],
                            capture_output=True)
    (root / 'javac.txt').write_bytes(result.stdout + result.stderr)
    if result.returncode:
        print(result.stderr.decode()); raise SystemExit(result.returncode)
    jar = root / 'plugins/palette-scenario/lib/scenario.jar'
    jar.parent.mkdir(parents=True)
    with zipfile.ZipFile(jar, 'w') as z:
        z.write(source / 'plugin.xml', 'META-INF/plugin.xml')
        for f in (root / 'classes').rglob('*.class'):
            z.write(f, f.relative_to(root / 'classes'))
    (root / 'config/options/ide.general.xml').write_text('<application><component name="GeneralSettings"><option name="showTipsOnStartup" value="false"/></component></application>')
elif not (root / 'plugins/palette-scenario/lib/scenario.jar').exists():
    p.error('restart requires a previous profile')
if a.inspect:
    cp = list((a.ide / 'lib').rglob('*.jar')) + list((root / 'plugins').rglob('*.jar'))
    subprocess.run(['/opt/homebrew/opt/openjdk@25/libexec/openjdk.jdk/Contents/Home/bin/javac', '--release', '21', '-cp', os.pathsep.join(map(str, cp)), '-d', str(root / 'classes'), str(source / 'PaletteScenario.java')], check=True)
    with zipfile.ZipFile(root / 'plugins/palette-scenario/lib/scenario.jar', 'w') as z:
        z.write(source / 'plugin.xml', 'META-INF/plugin.xml')
        for f in (root / 'classes').rglob('*.class'): z.write(f, f.relative_to(root / 'classes'))
props = {f'idea.{kind}.path': root / kind for kind in ['config', 'system', 'plugins', 'log']}
props.update({'takt.palette.scenario': root, 'takt.palette.phase': phase, 'takt.palette.lsp': a.lsp.resolve(),
              'idea.trust.all.projects': 'true', 'idea.initially.ask.config': 'never',
              'jb.consents.confirmation.enabled': 'false', 'idea.auto.reload.plugins': 'false'})
# An earlier successful phase must never mask a new startup failure.
(root / f'exit-code-{phase}').unlink(missing_ok=True)
(root / 'idea.properties').write_text('\n'.join(f'{k}={v}' for k, v in props.items()) + '\n')
info = json.loads((a.ide / 'Resources/product-info.json').read_text())
launch = next(x for x in info['launch'] if x.get('os') == 'macOS' and x.get('arch') == 'aarch64' and 'launcherPath' in x)
launcher = (a.ide / 'Resources' / launch['launcherPath']).resolve()
env = os.environ.copy()
env['RUSTROVER_PROPERTIES' if 'rustrover' in launcher.name else 'IDEA_PROPERTIES'] = str(root / 'idea.properties')
with (root / f'launcher-{phase}.log').open('w') as log:
    child = subprocess.Popen([str(launcher), str(root / 'project')], env=env, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    (root / f'pid-{phase}').write_text(str(child.pid))
print(json.dumps({'root': str(root), 'phase': phase, 'pid': child.pid, 'ide': info['buildNumber']}))

if a.wait:
    try:
        launcher_code = child.wait(timeout=240)
    except subprocess.TimeoutExpired:
        import signal
        os.killpg(child.pid, signal.SIGTERM)
        raise SystemExit('Own IDE scenario timed out')
    result = root / f'exit-code-{phase}'
    raise SystemExit(int(result.read_text()) if result.exists() and launcher_code == 0 else 1)
