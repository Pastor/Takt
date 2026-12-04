#!/usr/bin/env python3
"""Проверить 104 GIF и упаковать их рядом с проектом; сервис хранит src/.

Использование: после render-previews.py --all, из любого каталога.
Базовый stacker-project.zip должен содержать актуальный код/сценарии.
Только документация может обновляться при упаковке без перекомпиляции.
"""
import hashlib
import html
import json
from pathlib import Path
import sys
import zipfile

from PIL import Image, ImageChops
from stacker_routes import ensure_project

ROOT = Path(__file__).resolve().parents[1]
DESIGN = ROOT / 'docs/design/takt-791'
sys.path.insert(0, str(DESIGN))
from gif_palette import export_palette, indexed

PROJECT = ensure_project(ROOT)
PREVIEWS = DESIGN / 'previews'
OUTPUT = ROOT / 'examples/projects'
STYLES = {'operational': 'Операционный план', 'gost': 'Чертёж ЕСКД', 'diagnostic': 'Диагностический вид'}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def verify_gif(path, style, expected_ms, palette):
    """Полное декодирование и прозрачные разностные кадры без сокращения пути."""
    frames, durations = [], []
    with Image.open(path) as image:
        assert image.size == (1008, 713) and image.n_frames > 1, path
        for n in range(image.n_frames):
            image.seek(n)
            rgb = image.convert('RGB')
            if style == 'gost':
                r, g, b = rgb.split()
                assert not ImageChops.difference(r, g).getbbox() and not ImageChops.difference(g, b).getbbox(), path
            frames.append(indexed(rgb, palette))
            durations.append(image.info['duration'])
    assert sum(durations) == expected_ms, (path, sum(durations), expected_ms)
    temporary = path.with_suffix('.part.gif')
    frames[0].save(temporary, save_all=True, append_images=frames[1:], duration=durations,
                   loop=0, optimize=True, disposal=1, transparency=255)
    # Проверяем уже упакованное воспроизведение, а не только входные кадры.
    total = 0
    with Image.open(temporary) as check:
        for n in range(check.n_frames):
            check.seek(n)
            assert check.convert('RGBA').getextrema()[3] == (255, 255), (path, n, 'непрозрачный итоговый кадр')
            total += check.info['duration']
        count = check.n_frames
    assert total == expected_ms
    temporary.replace(path)
    return count


def catalog_html(cases, selected):
    rows = []
    for case in cases:
        links = ' · '.join('<a href="' + (style+'/' if len(selected)>1 else '') + case['id'] + '.gif">' + STYLES[style] + '</a>' for style in selected if style == 'operational' or int(case['id'][:2]) <= 28)
        outcome = 'Ожидаемый Guard: '+case['failure'] if case['failure'] else 'Ожидаемая штатная или аварийная реакция'
        rows.append(f'<tr><td>{case["id"][:2]}</td><td>{html.escape(case["title"])}</td><td>{html.escape(outcome)}</td><td>{links}</td></tr>')
    return ('<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
            '<title>Штабелятор: 48 сценариев</title><style>body{font:16px system-ui;margin:32px;color:#263442;background:#f8faf9}table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:12px;border-bottom:1px solid #cbd4d8}a{color:#176d9c}tr:hover{background:white}</style>'
            '<h1>Штабелятор: движение по проходам</h1><p>48 сценариев. X меняется на Y=0, затем Y вдоль штабеля, высота Z отдельно. '
            'Скорость просмотра: 160 мс/такт; модель: 10 Гц. В конце отрицательного сценария показан Guard и последний достоверный кадр.</p>'
            '<table><thead><tr><th>№</th><th>Сценарий</th><th>Исход</th><th>GIF</th></tr></thead><tbody>' + ''.join(rows) + '</tbody></table></html>').encode()


def write_zip(path, entries):
    temporary = path.with_suffix('.part.zip')
    with zipfile.ZipFile(temporary, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        for name, data in sorted(entries.items()):
            info = zipfile.ZipInfo(name, (2026, 12, 2, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data)
    with zipfile.ZipFile(temporary) as archive:
        assert archive.testzip() is None
        assert set(archive.namelist()) == set(entries)
    temporary.replace(path)


def main():
    source = (DESIGN/'mockup.js').read_text()
    cases = json.loads((DESIGN/'trace-data.js').read_text().split('window.STACKER_SCENARIOS=', 1)[1].rstrip(';\n'))
    assert len(cases) == 48
    model_sha = sha((PROJECT/'stacker.takt').read_bytes())
    assert model_sha in (DESIGN/'trace-data.js').read_text().splitlines()[0]
    all_entries, ops_entries, catalog = {}, {}, []
    for style in STYLES:
        palette = export_palette(style, (PREVIEWS/style/'sample.png').read_bytes(), source)
        for case in cases:
            if style != 'operational' and int(case['id'][:2]) > 28:
                continue
            scenario = (PROJECT/case['file']).read_bytes()
            assert len(json.loads(scenario)) == len(case['frames'])
            path = PREVIEWS/style/(case['id']+'.gif')
            milliseconds = (len(case['frames'])-1)*160+1500
            count = verify_gif(path, style, milliseconds, palette)
            data = path.read_bytes()
            all_entries[style+'/'+path.name] = data
            if style == 'operational':
                ops_entries['generated/top-view/'+path.name] = data
            catalog.append(dict(scenario=case['file'], style=style, ticks=len(case['frames']),
                                duration_ms=milliseconds, frames=count, sha256=sha(data),
                                scenario_sha256=sha(scenario), model_sha256=model_sha, failure=case['failure']))
            print(style, case['id'], len(data), flush=True)
    assert len(all_entries) == 104 and len(ops_entries) == 48
    all_entries['index.html'] = catalog_html(cases, list(STYLES))
    all_entries['catalog.json'] = json.dumps(catalog, ensure_ascii=False, indent=2).encode()
    write_zip(OUTPUT/'stacker-scenarios-gifs.zip', all_entries)
    (PREVIEWS/'gif-variants.zip').write_bytes((OUTPUT/'stacker-scenarios-gifs.zip').read_bytes())
    write_zip(PREVIEWS/'long-shift-variants.zip', {n:d for n,d in all_entries.items() if n.endswith('/19_long_shift.gif')})
    manifest = json.loads((PROJECT/'takt-project.json').read_text())
    with zipfile.ZipFile(OUTPUT/'stacker-project.zip') as old:
        project_entries = {n: old.read(n) for n in old.namelist() if not n.startswith(('generated/top-view/', 'media/', 'actions/'))}
    for file in manifest['files']:
        data = (PROJECT/file['name']).read_bytes()
        if file['kind'] != 'markdown':
            assert project_entries['src/'+file['name']] == data, 'Пересоберите базовый проект: '+file['name']
        project_entries['src/'+file['name']] = data
    project_entries['takt-project.json'] = (PROJECT/'takt-project.json').read_bytes()
    ops_entries['generated/top-view/index.html'] = catalog_html(cases, ['operational'])
    ops_entries['generated/top-view/catalog.json'] = json.dumps([c for c in catalog if c['style']=='operational'], ensure_ascii=False, indent=2).encode()
    project_entries.update(ops_entries)
    # Сервис сохраняет вложения media/ и восстанавливает их при импорте.
    # generated/top-view/ остаётся удобным каталогом операционных образцов.
    project_entries.update({'actions/'+n.replace('/', '__'):d for n,d in all_entries.items() if n.endswith('.gif')})
    project_entries['actions/metadata.json'] = (PROJECT/'actions/metadata.json').read_bytes()
    write_zip(OUTPUT/'stacker-project.zip', project_entries)
    write_zip(OUTPUT/'stacker-project-import.zip', {n:d for n,d in project_entries.items() if n=='takt-project.json' or n.startswith(('src/','resources/'))})
    (ROOT/'target/deliverables').mkdir(parents=True,exist_ok=True)
    (ROOT/'target/deliverables/stacker-project.zip').write_bytes((OUTPUT/'stacker-project.zip').read_bytes())
    print('PASS: 104 GIF; project contains 48 operational GIF', flush=True)
    for name in ['stacker-scenarios-gifs.zip', 'stacker-project.zip']:
        p = OUTPUT/name
        print(name, p.stat().st_size, sha(p.read_bytes()), flush=True)


if __name__ == '__main__':
    main()
