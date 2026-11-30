#!/usr/bin/env python3
"""Run a real non-headless IntelliJ scenario with a separate verification plugin.

Requires prepareSandbox, compiled real tools, an existing Gradle runner, JDK 21+
and the matching extracted IntelliJ platform. Does not control any other IDE.
"""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import signal
import zipfile
from check_log import has_edt_probe_error

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--root', type=Path, required=True)
parser.add_argument('--ide-home', type=Path, required=True)
parser.add_argument('--java-home', type=Path, required=True)
parser.add_argument('--gradle-runner', type=Path, required=True)
parser.add_argument('--old-tools', type=Path, required=True)
args = parser.parse_args()
root = args.root.resolve()
if root.exists():
    parser.error('--root must be a fresh directory')
if any(char.isspace() for char in str(root)):
    parser.error('--root must not contain whitespace (used as an exact process marker)')
source = Path(__file__).resolve().parent
plugin = source.parent
repo = plugin.parent.parent
sandbox = plugin / '.intellijPlatform/sandbox/intellij-takt/IC-2024.2.5'
root.mkdir(parents=True)
(root / 'project').mkdir()
(root / 'project/model.takt').write_text('start Idle;\n')
for kind in ('good', 'old', 'contract2'):
    (root / kind).mkdir()
for tool, cap in [('taktc', 'compile-v1'), ('takt-sim', 'simulate-v1'), ('takt-lsp', 'lsp-3.17')]:
    real = repo / 'target/precheck/debug' / tool
    if not real.is_file():
        parser.error(f'Build real tool first: {real}')
    (root / 'good' / tool).symlink_to(real)
    (root / 'old' / tool).symlink_to((args.old_tools / tool).resolve(strict=True))
    fixture = root / 'contract2' / tool
    fixture.write_text('#!/bin/sh\nprintf \'%s\\n\' \'{"tool":"' + tool
                       + '","contract":2,"version":"99.0.0","languageVersion":"0.19.0","capabilities":["'
                       + cap + '"]}\'\n')
    fixture.chmod(0o755)
config = root / 'sandbox/config/options'
config.mkdir(parents=True)
(config / 'ide.general.xml').write_text('<application><component name="GeneralSettings"><option name="showTipsOnStartup" value="false" /></component></application>')
plugins = root / 'sandbox/plugins'
shutil.copytree(sandbox / 'plugins', plugins)
classpath = [*args.ide_home.glob('lib/*.jar'), *plugins.rglob('*.jar')]
classes = root / 'classes'
classes.mkdir()
command = [str(args.java_home / 'bin/javac'), '--release', '21', '-cp', os.pathsep.join(map(str, classpath)),
           '-d', str(classes), str(source / 'ToolScenario.java')]
print('COMPILE:', command, flush=True)
subprocess.run(command, check=True)
jar = plugins / 'takt-ide-scenario/lib/scenario.jar'
jar.parent.mkdir(parents=True)
with zipfile.ZipFile(jar, 'w') as archive:
    archive.write(source / 'plugin.xml', 'META-INF/plugin.xml')
    for file in classes.rglob('*.class'):
        archive.write(file, file.relative_to(classes))
# A temporary init script configures only this Gradle invocation.
init = root / 'scenario.gradle'
def groovy(value):
    return "'" + str(value).replace('\\', '\\\\').replace("'", "\\'") + "'"
properties = {
    'idea.config.path': root / 'sandbox/config',
    'idea.system.path': root / 'sandbox/system',
    'idea.log.path': root / 'sandbox/log',
    'idea.plugins.path': plugins,
    'takt.scenario.root': root,
    'plugin.path': ','.join(str(p) for p in plugins.iterdir()),
    'idea.auto.reload.plugins': 'false',
    'idea.trust.all.projects': 'true',
    'idea.initially.ask.config': 'never',
    'jb.consents.confirmation.enabled': 'false',
    'ide.show.tips.on.startup.default.value': 'false',
}
init.write_text('allprojects { tasks.matching { it.name == "runIde" }.configureEach {\n'
                + 'args(' + groovy(root / 'project') + ')\n'
                + 'sandboxDirectory.set(file(' + groovy(root / 'sandbox') + '))\n'
                + 'sandboxConfigDirectory.set(file(' + groovy(root / 'sandbox/config') + '))\n'
                + 'sandboxSystemDirectory.set(file(' + groovy(root / 'sandbox/system') + '))\n'
                + 'sandboxLogDirectory.set(file(' + groovy(root / 'sandbox/log') + '))\n'
                + 'sandboxPluginsDirectory.set(file(' + groovy(plugins) + '))\n'
                + '\n'.join('jvmArgs(' + groovy('-D' + k + '=' + str(v)) + ')' for k, v in properties.items())
                + '\n} }\n')
command = ['sh', str(args.gradle_runner), '--init-script', str(init), 'runIde']
print('REAL IDE:', command, flush=True)
# Bounded wait; terminate only the process group created for this invocation on timeout.
with (root / 'launcher.log').open('w') as log:
    process = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    (root / "launcher-pid").write_text(str(process.pid))
    try:
        code = process.wait(timeout=300)
    except subprocess.TimeoutExpired:
        # Gradle may detach its single-use daemon. Match only our unique IDE marker.
        listing = subprocess.run(['ps', '-axo', 'pid=,args='], capture_output=True, text=True, check=True)
        marker = '-Dtakt.scenario.root=' + str(root)
        owned = []
        for line in listing.stdout.splitlines():
            parts = line.split(None, 2)
            if len(parts) == 3 and Path(parts[1]).name == 'java' and marker in parts[2].split():
                owned.append(int(parts[0]))
        for pid in owned:
            try:
                os.kill(pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
        os.killpg(process.pid, signal.SIGTERM)
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()
        print('IDE scenario timed out; only its process group was stopped', file=sys.stderr)
        sys.exit(124)
result = root / 'exit-code'
if not result.exists():
    print(f'IDE did not write scenario result; launcher exit={code}; see {root}', file=sys.stderr)
    sys.exit(1)
scenario_code = int(result.read_text())
# Success of the processes alone is insufficient: the IDE must not report UI blocking.
if has_edt_probe_error(root / 'launcher.log', root):
    print('FAIL: tool probe blocked the IDE event thread', file=sys.stderr)
    scenario_code = 1
print((root / 'events.txt').read_text())
print(f'launcher exit={code}; scenario exit={scenario_code}')
sys.exit(scenario_code if scenario_code else (0 if code == 0 else 1))
