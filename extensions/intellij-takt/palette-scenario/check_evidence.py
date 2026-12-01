#!/usr/bin/env python3
"""Verify actual IDE colors, lifecycle evidence and packaged canonical asset."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import zipfile

p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--evidence', type=Path, required=True)
p.add_argument('--plugin-zip', type=Path, required=True)
a = p.parse_args()
repo = Path(__file__).resolve().parents[3]
asset_bytes = (repo / 'editor/syntax-palettes.json').read_bytes()
asset = json.loads(asset_bytes)
roles = {
    'KEYWORD': 'keyword', 'IDENTIFIER': 'variable', 'NUMBER': 'number',
    'STRING': 'string', 'OPERATOR': 'operator', 'DOT': 'operator',
    'LINE_COMMENT': 'comment', 'DOC_COMMENT': 'comment', 'BLOCK_COMMENT': 'comment',
    'SEMICOLON': 'variable', 'COMMA': 'variable', 'COLON': 'variable',
    'PARENTHESES': 'variable', 'BRACES': 'variable', 'BRACKETS': 'variable',
    'PARAMETER': 'parameter', 'CONSTANT': 'constant', 'PORT': 'port',
    'TYPE': 'type', 'FUNCTION': 'function', 'CLASS': 'class', 'ENUM_MEMBER': 'constant',
}
checks = 0
for name in ['idea', 'rustrover']:
    root = a.evidence / name
    for phase in ['first', 'restart']:
        assert (root / f'exit-code-{phase}').read_text() == '0', (name, phase)
        assert 'PASS complete' in (root / f'events-{phase}.txt').read_text(), (name, phase)
    assert 'B survived real process restart' in (root / 'events-restart.txt').read_text()
    rendered = (root / 'rendered-keys.txt').read_text()
    for key in ['TAKT_PORT', 'TAKT_PARAMETER', 'TAKT_CONSTANT', 'TAKT_TYPE']:
        assert key in rendered, (name, key)
    rows = json.loads((root / 'colors.json').read_text())
    assert {(r['id'], r['dark']) for r in rows} == {(i, dark) for i in ['a', 'b', 'c'] for dark in [False, True]}
    for row in rows:
        palette = next(x for x in asset['palettes'] if x['id'] == row['id'])['dark' if row['dark'] else 'light']
        for key, role in roles.items():
            assert row['TAKT_' + key] == palette[role], (name, row['id'], key)
            checks += 1
assert (a.evidence / 'idea/exit-code-inspect').read_text() == '0'
assert 'PASS native Revert resets A to saved B' in (a.evidence / 'idea/events-inspect.txt').read_text()
with zipfile.ZipFile(a.plugin_zip) as z:
    jars = [n for n in z.namelist() if n.endswith('/intellij-takt-0.8.0.jar')]
    assert len(jars) == 1
    assert not any('scenario' in n.lower() for n in z.namelist())
    with zipfile.ZipFile(io.BytesIO(z.read(jars[0]))) as jar:
        assert jar.read('takt/syntax-palettes.json') == asset_bytes
        assert b'<version>0.8.0</version>' in jar.read('META-INF/plugin.xml')
        assert not any('scenario' in n.lower() for n in jar.namelist())
for line in (a.evidence / 'SHA256SUMS').read_text().splitlines():
    expected, name = line.split('  ', 1)
    assert hashlib.sha256((a.evidence / name).read_bytes()).hexdigest() == expected, name
print(f'PASS {checks} actual IDE RGB checks; native lifecycle/restarts/Reset; ZIP/JAR asset equality; evidence hashes')
