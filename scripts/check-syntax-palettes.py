#!/usr/bin/env python3
"""Validate the shared palette source against approved TAKT-769 evidence."""
import json
import subprocess
import sys
from pathlib import Path

from gatelib import require_input

ROOT = Path(__file__).resolve().parents[1]
ASSET = ROOT / 'editor/syntax-palettes.json'
REFERENCE = ROOT / 'docs/measurements/takt-769/palettes.json'


def luminance(color):
    assert len(color) == 7 and color[0] == '#'
    rgb = [int(color[i:i+2], 16) / 255 for i in (1, 3, 5)]
    linear = [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in rgb]
    return sum(c * w for c, w in zip(linear, (.2126, .7152, .0722)))


def read_json(path):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except (OSError, UnicodeError, ValueError) as error:
        sys.exit(f'FAIL {path}: {error}')


def check():
    asset = read_json(ASSET)
    reference = read_json(REFERENCE)
    palette_note = require_input('палитры источника', len(asset['palettes']), minimum=3, source=ASSET)
    reference_note = require_input('палитры эталона', len(reference), minimum=3, source=REFERENCE)
    reference_colors = [color for p in reference for theme in ('light', 'dark') for color in p[theme].values()]
    reference_color_note = require_input('цвета эталона', len(reference_colors), minimum=72, source=REFERENCE)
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
    color_note = require_input('проверенные цвета источника', len(ratios), minimum=72, source=ASSET)
    print(f'{ASSET}: {palette_note}; {color_note}')
    print(f'{REFERENCE}: {reference_note}; {reference_color_note}')
    print(f'PASS: exact approved palettes; default c; {len(ratios)} contrasts >= {min(ratios):.3f}:1')


def main():
    if sys.argv[1:] == ['--self-test']:
        return subprocess.call([sys.executable, str(ROOT / 'scripts/test-syntax-palettes.py')])
    if sys.argv[1:]:
        sys.exit('usage: check-syntax-palettes.py [--self-test]')
    try:
        check()
    except (AssertionError, KeyError, TypeError, ValueError) as error:
        sys.exit(f'FAIL {ASSET} / {REFERENCE}: {error}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
