#!/usr/bin/env python3
"""Install Takt syntax presets into one explicitly selected local Zed settings file."""
import argparse
import copy
import json
import os
from pathlib import Path
import tempfile

ASSET = Path(__file__).resolve().parents[1] / 'palettes/syntax-palettes.json'


def parse_jsonc(source):
    """Accept JSON with comments/trailing commas, without interpreting string contents."""
    decoder = json.JSONDecoder()
    chunks = []
    index = 0
    while index < len(source):
        if source[index] == '"':
            _, end = decoder.raw_decode(source, index)
            chunks.append(source[index:end])
            index = end
        elif source.startswith('//', index):
            end = source.find('\n', index)
            index = len(source) if end == -1 else end
            chunks.append(' ')
        elif source.startswith('/*', index):
            end = source.find('*/', index + 2)
            if end == -1:
                raise ValueError('Unterminated JSONC comment')
            chunks.append(' ')
            index = end + 2
        else:
            chunks.append(source[index])
            index += 1
    stripped = ''.join(chunks)
    chunks = []
    index = 0
    while index < len(stripped):
        if stripped[index] == '"':
            _, end = decoder.raw_decode(stripped, index)
            chunks.append(stripped[index:end])
            index = end
        else:
            end = index + 1
            if stripped[index] == ',':
                while end < len(stripped) and stripped[end].isspace():
                    end += 1
                if end < len(stripped) and stripped[end] in '}]':
                    index += 1
                    continue
            chunks.append(stripped[index])
            index += 1
    return json.loads(''.join(chunks))


def object_at(parent, key):
    value = parent.setdefault(key, {})
    if not isinstance(value, dict):
        raise ValueError(f'{key} must be an object')
    return value


def overrides(palette, light, dark):
    return {name: {'syntax': {'takt.' + role: {'color': color}
                              for role, color in palette[appearance].items()}}
            for appearance, name in [('light', light), ('dark', dark)]}


def canonical_profile(profile, palette):
    """Recognize only the exact generated shape and colors, under any two theme names."""
    if not isinstance(profile, dict):
        return False
    settings = profile.get('settings')
    if not isinstance(settings, dict):
        return False
    themes = settings.get('theme_overrides')
    if not isinstance(themes, dict) or len(themes) != 2:
        return False
    light, dark = themes
    if not all(isinstance(name, str) and name for name in (light, dark)):
        return False
    return any(profile == {'base': 'user', 'settings': {'theme_overrides': overrides(palette, first, second)}}
               for first, second in [(light, dark), (dark, light)])


def install(settings, contract, choice, light, dark):
    result = copy.deepcopy(settings)
    if not isinstance(result, dict):
        raise ValueError('Settings must be an object')
    theme = result.get('theme', {})
    if isinstance(theme, dict):
        light = light or theme.get('light')
        dark = dark or theme.get('dark')
    if not isinstance(light, str) or not isinstance(dark, str) or not light or not dark or light == dark:
        raise ValueError('Specify distinct --light-theme and --dark-theme names, or theme.light/dark')
    palettes = {palette['id']: palette for palette in contract['palettes']}
    palette = palettes[choice or contract['default']]
    target = object_at(result, 'theme_overrides')
    for name, styles in overrides(palette, light, dark).items():
        object_at(object_at(target, name), 'syntax').update(styles['syntax'])
    language = object_at(object_at(result, 'languages'), 'Takt')
    # An explicit existing user mode remains authoritative, including "off".
    language.setdefault('semantic_tokens', 'full')
    profiles = object_at(result, 'profiles')
    for candidate in palettes.values():
        name = 'Takt: ' + candidate['name']
        generated = {'base': 'user', 'settings': {'theme_overrides': overrides(candidate, light, dark)}}
        if name in profiles and not canonical_profile(profiles[name], candidate):
            raise ValueError(f'Existing profile {name!r} differs; rename it before installation')
        profiles[name] = generated
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--settings', type=Path, required=True, help='Explicit local settings.json path')
    parser.add_argument('--palette', choices=['a', 'b', 'c'], help='Persistent choice; default C')
    parser.add_argument('--light-theme', help='Existing light theme name; does not select a theme')
    parser.add_argument('--dark-theme', help='Existing dark theme name; does not select a theme')
    args = parser.parse_args()
    temporary = None
    try:
        path = args.settings.expanduser().resolve(strict=True)
        if path.stat().st_size > 4 * 1024 * 1024:
            raise ValueError('Settings exceeds 4 MiB')
        source = path.read_text(encoding='utf-8')
        contract = json.loads(ASSET.read_text(encoding='utf-8'))
        settings = install(parse_jsonc(source), contract, args.palette, args.light_theme, args.dark_theme)
        encoded = json.dumps(settings, ensure_ascii=False, indent=2) + '\n'
        if source != encoded:
            # Never overwrite a backup. Keep source permissions; no settings content is logged.
            with tempfile.NamedTemporaryFile(prefix=path.name + '.bak-', dir=path.parent, delete=False) as backup:
                os.fchmod(backup.fileno(), path.stat().st_mode & 0o777)
                backup.write(source.encode('utf-8'))
            with tempfile.NamedTemporaryFile(prefix=path.name + '.tmp-', dir=path.parent, delete=False) as output:
                temporary = Path(output.name)
                os.fchmod(output.fileno(), path.stat().st_mode & 0o777)
                output.write(encoded.encode('utf-8'))
                output.flush()
                os.fsync(output.fileno())
            # Refuse an intervening settings edit instead of losing it.
            if path.read_text(encoding='utf-8') != source:
                raise ValueError('Settings changed during installation; retry')
            os.replace(temporary, path)
        print('Takt preset installed. Native selector is temporary; rerun with --palette for persistence.')
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f'Cannot install Takt presets: {error}\n')
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
