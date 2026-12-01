#!/usr/bin/env python3
"""Validate the shared palette source against approved TAKT-769 evidence."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
asset = json.loads((ROOT / 'editor/syntax-palettes.json').read_text())
reference = json.loads((ROOT / 'docs/measurements/takt-769/palettes.json').read_text())
assert asset['schemaVersion'] == 1
assert asset['default'] == 'c'
assert asset['palettes'] == reference, 'approved colors/metadata changed'
assert [p['id'] for p in asset['palettes']] == ['a', 'b', 'c']
assert asset['tokenTypes'] == ['keyword', 'variable', 'function', 'type', 'enumMember', 'string', 'number', 'comment', 'operator', 'class', 'parameter']
assert asset['tokenModifiers'] == ['declaration', 'readonly', 'port', 'input', 'output', 'inout']
roles = asset['roles']
assert set(roles) == set(reference[0]['light'])
for role, mapping in roles.items():
    assert mapping['tokenType'] in asset['tokenTypes'], role
    assert all(m in asset['tokenModifiers'] for m in mapping['modifiers']), role
assert roles['constant'] == {'tokenType': 'variable', 'modifiers': ['readonly']}
assert roles['port'] == {'tokenType': 'variable', 'modifiers': ['port']}


def luminance(color):
    assert len(color) == 7 and color[0] == '#'
    rgb = [int(color[i:i+2], 16) / 255 for i in (1, 3, 5)]
    linear = [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in rgb]
    return sum(c * w for c, w in zip(linear, (.2126, .7152, .0722)))


ratios = []
for palette in asset['palettes']:
    for theme, background in [('light', '#EDEDE7'), ('dark', '#1C1F1A')]:
        assert set(palette[theme]) == set(roles)
        for role, color in palette[theme].items():
            a, b = sorted([luminance(color), luminance(background)])
            ratio = (b + .05) / (a + .05)
            assert ratio >= 4.5, (palette['id'], theme, role, ratio)
            ratios.append(ratio)
assert len(ratios) == 72
print(f'PASS: exact approved palettes; default c; 72 contrasts >= {min(ratios):.3f}:1')
