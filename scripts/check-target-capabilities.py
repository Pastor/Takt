#!/usr/bin/env python3
"""Сверка матрицы с реестром и ссылками; --write обновляет производные таблицы.

Не анализирует семантику генераторов: её проверяют указанные тесты и CLI-пробы.
--self-test проверяет отставание документа, потерю цели, кода и свидетельства.
--check-git требует Git-дерево в --root и полный SHA коммита base;
проверяет свидетельства в immutable-ревизии. Без него архивы не требуют Git.
--root позволяет воспроизвести дефект документации на прежнем дереве.
"""
import argparse
import copy
import json
from pathlib import Path
import re
import tempfile
import subprocess
import sys
from urllib.parse import quote

from gatelib import require_input

ROOT = Path(__file__).resolve().parents[1]
START = '<!-- BEGIN TARGET CAPABILITIES -->'
END = '<!-- END TARGET CAPABILITIES -->'
INTRO = ('Эквивалентность относится к проверенному общему подмножеству при одинаковых '
         'входах, порядке исполнения, профиле времени и настройках защит. Успех генерации '
         'не доказывает совпадение трасс. Матрица фиксирует базу bb1b5295. Проверенные '
         'вложенные таймеры и начальный отсчёт корневого after 2t SV описаны раздельно. «Да» означает поддержку конструкции, '
         'а не доказательство всех её сочетаний. Парные цели наследуют ограничения языка вывода.')


def read_registry(root):
    path = root / 'docs/target-capabilities.json'
    require_input('файлы реестра возможностей', int(path.is_file()), source=path)
    text = path.read_text()
    require_input('символы реестра возможностей', len(text.strip()), source=path)
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        require_input('разобранные реестры JSON', 0, source=path)
    require_input('поля реестра возможностей', len(data) if isinstance(data, dict) else 0,
                  source=path)
    return data


def validate(data, root):
    errors = []
    registry = root / 'docs/target-capabilities.json'
    for field, name in [('rows', 'строки матрицы'), ('targets', 'цели матрицы')]:
        entries = data.get(field)
        require_input(name, len(entries) if isinstance(entries, list) else 0,
                      source=f'{registry}:{field}')
    targets = data['targets']
    source = (root / 'takt-lang/src/compile.rs').read_text()
    names = set(re.findall(r'Target::\w+ => "([a-z-]+)"', source))
    if not names or set(targets) != names | {'sim'} or len(targets) != len(names) + 1:
        errors.append('набор целей неполон или содержит повторы')
    if not data['rows'] or len({r['id'] for r in data['rows']}) != len(data['rows']):
        errors.append('нет строк или повтор идентификатора')
    diagnostics = (root / 'docs/diagnostics/README.md').read_text()
    for row in data['rows']:
        if set(row['support']) != set(targets) or not all(row['support'].values()):
            errors.append(f"{row['id']}: неполное покрытие целей")
        for code in row['diagnostics']:
            if f'`{code}`' not in diagnostics:
                errors.append(f"{row['id']}: неизвестная диагностика {code}")
        if len(row.get('examples', [])) < 2:
            errors.append(f"{row['id']}: нет пары воспроизводимых примеров")
        if not row['guarantee'] or not row['evidence']:
            errors.append(f"{row['id']}: нет гарантии или свидетельства")
        for example in row.get('examples', []):
            if example['target'] not in targets or example['target'] == 'sim':
                errors.append(f"{row['id']}: неверная цель CLI-примера")
            if 'fixture' in example and not (root / example['fixture']).is_file():
                errors.append(f"{row['id']}: потерян пример {example['fixture']}")
        for ev in row['evidence']:
            p = root / ev['path']
            if not p.is_file() or ev['symbol'] not in p.read_text():
                errors.append(f"{row['id']}: потеряно свидетельство {ev}")
    return errors


def validate_git(data, root):
    """Проверяет именно ревизию ссылки, независимо от рабочего файла."""
    def git(*args):
        return subprocess.run(['git', '-C', str(root), *args],
                              capture_output=True, text=True)

    try:
        tree = git('rev-parse', '--show-toplevel')
        if tree.returncode or Path(tree.stdout.strip()).resolve() != root.resolve():
            return ['Git-свидетельства: --root должен быть корнем Git-дерева']
        base = data.get('base', '')
        if not re.fullmatch(r'[0-9a-f]{40}', base):
            return ['Git-свидетельства: base должен быть полным SHA коммита']
        revision = git('cat-file', '-t', base)
        if revision.returncode or revision.stdout.strip() != 'commit':
            return [f'Git-свидетельства: коммит {base} недоступен']
        files = {}
        errors = []
        count = 0
        for row in data['rows']:
            for ev in row['evidence']:
                count += 1
                path = ev['path']
                if path not in files:
                    files[path] = git('show', f'{base}:{path}')
                result = files[path]
                if result.returncode or ev['symbol'] not in result.stdout:
                    errors.append(f"{row['id']}: Git-свидетельство отсутствует в {base}: {ev}")
        if not errors:
            print(f'Git-свидетельства: {count}/{count} в {base}')
        return errors
    except OSError as error:
        return [f'Git-свидетельства: Git недоступен: {error}']


def self_test_git():
    """Настоящий Git: символ рабочего дерева не подменяет содержимое коммита."""
    with tempfile.TemporaryDirectory() as tmp:
        tree = Path(tmp)
        def git(*args):
            return subprocess.run(['git', '-C', str(tree), *args], check=True,
                                  capture_output=True, text=True).stdout.strip()
        git('init')
        witness = tree / 'witness.txt'
        witness.write_text('old_symbol')
        git('add', 'witness.txt')
        git('-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Gate',
            '-c', 'user.email=gate@example.invalid',
            '-c', 'commit.gpgsign=false', 'commit', '-m', 'fixture')
        base = git('rev-parse', 'HEAD')
        data = {'base': base, 'rows': [{'id': 'fixture', 'evidence': [
            {'path': 'witness.txt', 'symbol': 'old_symbol'}]}]}
        assert not validate_git(data, tree)
        witness.write_text('new_symbol')
        assert not validate_git(data, tree), 'рабочий файл заменил ревизию'
        cases = []
        for field, value in [('symbol', 'new_symbol'), ('path', 'missing.txt')]:
            bad = copy.deepcopy(data)
            bad['rows'][0]['evidence'][0][field] = value
            cases.append((field, bad))
        for value in ['0' * 40, base[:8], git('hash-object', '-w', 'witness.txt')]:
            bad = copy.deepcopy(data)
            bad['base'] = value
            cases.append(('base=' + value, bad))
        for name, bad in cases:
            assert validate_git(bad, tree), f'Git принял {name}'
        archive = tree / 'archive'
        archive.mkdir()
        assert validate_git(data, archive), 'архив принят как Git-дерево'
        with tempfile.TemporaryDirectory() as empty_path:
            result = subprocess.run(
                [sys.executable, '-c',
                 'import sys; sys.path.insert(0, sys.argv[1]); '
                 'import runpy; m=runpy.run_path(sys.argv[2]); '
                 'assert m["validate_git"]({}, m["Path"](sys.argv[3]))',
                 str(Path(__file__).parent), str(Path(__file__).resolve()), str(tree)],
                env={'PATH': empty_path}, capture_output=True, text=True)
            assert result.returncode == 0, result.stderr
    print('Git-самопроверка: 7 отказов; коммит независим от рабочего дерева')


def url(ev, base):
    return f"https://github.com/Pastor/Takt/blob/{base}/" + quote(ev['path'])


def markdown(data):
    targets = data['targets']
    lines = [START, '### Возможности и гарантии целей', '', INTRO.replace('bb1b5295', data['base']), '',
             '| Конструкция / режим | ' + ' | '.join(f'`{t}`' for t in targets) + ' |',
             '|---|' + '---|' * len(targets)]
    for r in data['rows']:
        lines.append('| ' + r['title'] + ' | ' + ' | '.join(r['support'][t] for t in targets) + ' |')
    lines += ['', 'Диагностики и границы гарантий:', '']
    for r in data['rows']:
        codes = ', '.join(f'`{c}`' for c in r['diagnostics']) or 'специальной диагностики нет'
        links = ', '.join(f"[{ev['path'].rsplit('/', 1)[-1]}]({url(ev, data['base'])})" for ev in r['evidence'])
        lines += [f"- **{r['title']}** ({codes}). {r['guarantee']} Проверка: {links}."]
    lines += ['', 'Источник таблицы — [реестр возможностей](docs/target-capabilities.json). '
              'Проверка `python3 scripts/check-target-capabilities.py` сверяет обе публикации, '
              'полноту целей, коды диагностик и наличие свидетельств. '
              'Режим `--check-git` проверяет пути и символы в коммите `base` и обязателен в precheck; '
              'без него `--root` работает с архивом без Git. '
              'Она не заменяет запуск тестов и сравнение трасс.', END]
    return '\n'.join(lines)


def typst(data):
    lines = ['// Создано scripts/check-target-capabilities.py --write; источник docs/target-capabilities.json.',
             '== Матрица возможностей и гарантий <target-capabilities>', INTRO.replace('bb1b5295', data['base']), '',
             '#text(size: 8pt)[', '#table(columns: (2fr, 1fr, 1fr, 1fr, 1fr, 1fr, 1fr, 1fr, 1fr),',
             'table.header([Конструкция / режим], ' + ', '.join(f'[`{t}`]' for t in data['targets']) + '),']
    for r in data['rows']:
        lines.append('[' + r['title'] + '], ' + ', '.join('[' + r['support'][t] + ']' for t in data['targets']) + ',')
    lines += [')', ']', '']
    for r in data['rows']:
        codes = ', '.join(f'`{c}`' for c in r['diagnostics']) or 'специальной диагностики нет'
        lines += [f"=== {r['title']}", f"Диагностика: {codes}. {r['guarantee']}", 'Проверка:']
        for ev in r['evidence']:
            lines += [f"- #link(\"{url(ev, data['base'])}\")[`{ev['path'].rsplit('/', 1)[-1]}`]: `{ev['symbol']}`."]
        lines += ['']
    lines += ['Таблица строится из `docs/target-capabilities.json`. Проверка',
              '`python3 scripts/check-target-capabilities.py` сверяет её с реестром,',
              'кодами диагностик и свидетельствами. Режим `--check-git`, обязательный в precheck,',
              'проверяет пути и символы в коммите `base`; без него `--root` допускает архив без Git.',
              'Проверка не заменяет исполнение тестов.']
    return '\n'.join(lines) + '\n'


def publications(data, root, write=False):
    errors = []
    readme = root / 'README.md'
    text = readme.read_text()
    section = markdown(data)
    if START in text and END in text:
        expected = text[:text.index(START)] + section + text[text.index(END) + len(END):]
    else:
        expected = text + '\n' + section + '\n'
    book = root / 'book/src/14-targets/capabilities.typ'
    for path, content in [(readme, expected), (book, typst(data))]:
        if write:
            path.write_text(content)
        elif not path.is_file() or path.read_text() != content:
            errors.append(f'{path.relative_to(root)}: матрица отстала от реестра')
    targets = (root / 'book/src/14-targets/index.typ').read_text()
    if '#include "capabilities.typ"' not in targets:
        errors.append('матрица не подключена к книге и онлайн-справке')
    for path in ['book/src/introduction.typ', 'book/src/01-overview/index.typ', 'book/src/14-targets/index.typ']:
        text = (root / path).read_text()
        if re.search(r'порождает эквивалентный код для каждой цели|одинаково\] во всех целях|поведение модели\nодинаково', text):
            errors.append(f'{path}: безусловное обещание эквивалентности')
    return errors


def self_test_inputs(data):
    """Пустой вход отвергается до чтения публикаций и запуска CLI."""
    cases = [('отсутствующий реестр', None),
             ('пустой файл', ''),
             ('повреждённый JSON', '{'),
             ('пустой объект', '{}'),
             ('пустой список', '[]')]
    for field in ['rows', 'targets']:
        for missing in [False, True]:
            bad = copy.deepcopy(data)
            if missing:
                del bad[field]
            else:
                bad[field] = []
            cases.append((f'{field}: ' + ('нет поля' if missing else 'пусто'), json.dumps(bad)))
    with tempfile.TemporaryDirectory() as tmp:
        tree = Path(tmp)
        registry = tree / 'docs/target-capabilities.json'
        registry.parent.mkdir()
        for name, content in cases:
            if content is None:
                registry.unlink(missing_ok=True)
            else:
                registry.write_text(content)
            modes = [[], ['--write'], ['--self-test'], ['--probe', str(tree / 'missing-taktc')]]
            for mode in modes + [['--check-git', *mode] for mode in modes]:
                result = subprocess.run(
                    [sys.executable, str(Path(__file__).resolve()), '--root', str(tree), *mode],
                    capture_output=True, text=True, timeout=10)
                assert result.returncode == 1 and 'не достиг границы' in result.stderr, (
                    f'{name} {mode}: ожидался отказ границы (exit=1), '
                    f'получено {result.returncode}: {result.stdout}{result.stderr}')
                assert not (tree / 'README.md').exists(), 'пустой вход изменил публикацию'
            print(f'Отрицательная проба: {name}: 8 режимов, exit=1')


def self_test(data, root):
    errors = validate(data, root)
    assert not errors, errors
    self_test_inputs(data)
    for mutate in [lambda d: d['targets'].pop(),
                   lambda d: d['rows'][0]['support'].pop('rust'),
                   lambda d: d['rows'][0]['diagnostics'].append('MISSING-999'),
                   lambda d: d['rows'][0]['evidence'][0].update(symbol='NO_SUCH_WITNESS')]:
        bad = copy.deepcopy(data)
        mutate(bad)
        assert validate(bad, root), 'повреждённый реестр принят'
    with tempfile.TemporaryDirectory() as tmp:
        tree = Path(tmp)
        for path in ['README.md', 'book/src/14-targets/index.typ', 'book/src/introduction.typ', 'book/src/01-overview/index.typ']:
            dst = tree / path
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_text((root / path).read_text())
        publications(data, tree, write=True)
        assert not publications(data, tree)
        (tree / 'README.md').write_text('прежнее обещание без матрицы\n')
        assert publications(data, tree), 'потеря матрицы не обнаружена'
        publications(data, tree, write=True)
        (tree / 'book/src/introduction.typ').write_text('порождает эквивалентный код для каждой цели')
        assert publications(data, tree), 'безусловное обещание не обнаружено'
    print('Самопроверка: отставание, потеря цели, диагностики, свидетельства и прежнее обещание обнаружены')


def probes(data, root, taktc):
    errors = []
    count = 0
    for row in data['rows']:
        for i, example in enumerate(row['examples']):
            with tempfile.TemporaryDirectory(prefix='takt-capability-') as tmp:
                work = Path(tmp)
                source = work / 'capability_example.takt'
                source.write_text(example.get('source') or (root / example['fixture']).read_text())
                out = work / 'out'
                cmd = [str(taktc.resolve()), 'compile', '-t', example['target'], str(source), '-o', str(out)] + example.get('args', [])
                result = subprocess.run(cmd, capture_output=True, text=True, cwd=root)
                output = result.stdout + result.stderr
                generated = '\n'.join(p.read_text() for p in out.glob('*') if p.is_file())
                valid = (result.returncode == example['exit']
                         and all(code in output for code in example.get('codes', []))
                         and ('contains' not in example or example['contains'] in generated)
                         and ('absent' not in example or example['absent'] not in generated))
                count += 1
                if not valid:
                    errors.append(f"{row['id']}[{i}] {example['target']}: exit={result.returncode}, ожидалось {example['exit']}\n{output}")
    print(f'CLI-примеры матрицы: {count - len(errors)}/{count}')
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--write', action='store_true')
    parser.add_argument('--self-test', action='store_true')
    parser.add_argument('--check-git', action='store_true')
    parser.add_argument('--probe', type=Path, metavar='TAKTC')
    args = parser.parse_args()
    data = read_registry(args.root)
    if args.self_test:
        self_test(data, args.root)
        if args.check_git:
            self_test_git()
            errors = validate_git(data, args.root)
            if errors:
                print('\n'.join(errors))
                return 1
        return 0
    errors = validate(data, args.root)
    if args.check_git:
        errors += validate_git(data, args.root)
    if not errors:
        errors += publications(data, args.root, args.write)
    if args.probe and not errors:
        errors += probes(data, args.root, args.probe)
    if errors:
        print('\n'.join(errors))
        return 1
    print(f"Матрица: {len(data['rows'])} строк, {len(data['targets'])} целей; книга и README согласованы")
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
