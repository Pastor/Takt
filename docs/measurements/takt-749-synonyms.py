#!/usr/bin/env python3
"""Воспроизводимые пробы форм языка; продукт и корпус примеров не меняются."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
TAKTC = ROOT / 'target/precheck/debug/taktc'


def run(*args, source=None):
    result = subprocess.run([str(TAKTC), *map(str, args)], input=source,
                            text=True, capture_output=True, cwd=ROOT)
    if result.returncode:
        raise RuntimeError(f'{args}: exit {result.returncode}\n{result.stderr}')
    return result.stdout


def block(body, declarations='var n: u8 := 0;'):
    return f'{declarations}\nstart Run {{ always {{ {body} }} }}\n'


OBSERVER = '''model Press { start Idle { ref Busy; } state Busy; }
model Watch {
    var n: u8 := 0;
    cond Ready = CONDITION;
    invariant Known = CONDITION;
    start Work { always { n := n + 1; } ref Done: CONDITION; }
    state Done;
}
start Main = Press | Watch;
'''
# Одинаковые операнды и области видимости: меняется только исследуемая форма.
PAIRS = {
    'conditional_loop': (block('while n < 3 { n := n + 1; }'),
                         block('loop n < 3 { n := n + 1; }')),
    'unconditional_loop': (block('loop { n := n + 1; break; }'),
                           block('while true { n := n + 1; break; }')),
    'state_equal': tuple(OBSERVER.replace('CONDITION', x)
                         for x in ('S(Press) = Idle', 'Press = Idle')),
    'state_not_equal': tuple(OBSERVER.replace('CONDITION', x)
                             for x in ('S(Press) != Idle', 'Press != Idle')),
    'port_write': tuple(block(x, 'out led: u8; var n: u8 := 1;')
                        for x in ('led := n + 1;', 'led <- n + 1;')),
    'port_read': tuple(block(x, 'in sensor: u8; var n: u8 := 0;')
                       for x in ('n := sensor;', 'sensor -> n;')),
    'port_inout': tuple(block(x, 'inout bus: u8 := 0; var n: u8 := 0;')
                        for x in ('bus := n; n := bus;', 'bus <- n; bus -> n;')),
    'guard_marker': tuple(f'var n: u8 := 0;\n{x}\nstart Run {{ always {{ n := n + 1; }} }}\n'
                          for x in (': n < 3;', ': [Guard] n < 3;')),
    'numeric_literal': tuple(block(f'n := {x};') for x in ('16', '0x10')),
    'duration_literal': tuple(f'start Run {{ ref Done: after {x}; }}\nstate Done;\n'
                              for x in ('1s', '1000ms')),
    'address_declaration': ('out led: u8 at 0x100;\nstart Run { enter { led := 1; } }\n',
                            'out led: u8;\naddress led = 0x100;\nstart Run { enter { led := 1; } }\n'),
}
# Отдельная компилируемая форма: имя обязательства нельзя терять при переписывании.
SINGLE = {'named_invariant': 'var n: u8 := 0;\ninvariant Bounded = n < 3;\nstart Run { always { n := n + 1; } }\n',
          'comparison_not_arrow': block('if n<-1 { n := 0; }', 'var n: i64 := 0;')}


def emitted(path, directory, target):
    suffix = {'c': 'c', 'rust': 'rs'}[target]
    output = directory / f'result.{suffix}'
    run('compile', path, '-t', target, '-o', output)
    files = {str(p.relative_to(directory)): p.read_bytes()
             for p in directory.rglob('*') if p.is_file()}
    assert files and all(files.values()), (path, target)
    return files


def digest(files):
    return hashlib.sha256(b''.join(k.encode() + b'\0' + v
                                  for k, v in sorted(files.items()))).hexdigest()


def probe(directory, name, sources):
    path = directory / 'probe.takt'
    rows = []
    outputs = []
    for index, source in enumerate(sources):
        source = run('fmt', '--stdin', source=source)
        source = '// leading-marker\n' + source.replace('always {', 'always {\n// inner-marker\n', 1) + '// trailing-marker\n'
        formatted = run('fmt', '--stdin', source=source)
        assert run('fmt', '--stdin', source=formatted) == formatted, name
        comments = lambda text: re.findall(r'//[^\n]*|/\*.*?\*/', text, re.S)
        assert comments(source) == comments(formatted), name
        targets = {}
        for target in (('c',) if name.startswith('state_') else ('c', 'rust')):
            dest = directory / f'{name}-{index}-{target}-before'
            dest.mkdir()
            path.write_text(source)
            before = emitted(path, dest, target)
            dest = directory / f'{name}-{index}-{target}-after'
            dest.mkdir()
            path.write_text(formatted)
            after = emitted(path, dest, target)
            assert before == after, (name, target, 'fmt changed generated code')
            targets[target] = after
            if name == 'unconditional_loop' and target == 'c':
                harness = directory / 'loop-harness.c'
                harness.write_text('#include "probe.h"\nint main(void) { Probe p; Probe_init(&p); '
                                   'for (int i = 0; i < 3; ++i) Probe_tick(&p); return p.n != 3; }\n')
                executable = directory / f'loop-{index}'
                subprocess.run(['cc', '-std=c11', '-I', str(dest / 'result.c'),
                                str(dest / 'result.c/probe.c'), str(harness),
                                '-o', str(executable)], check=True, capture_output=True)
                subprocess.run([str(executable)], check=True, capture_output=True)
        path.write_text(formatted)
        run('fmt', '--check', path)
        rows.append({'formatted': formatted, 'comments': len(comments(source)),
                     'sha256': {t: digest(v) for t, v in targets.items()}})
        outputs.append(targets)
    if len(outputs) == 2 and name != 'unconditional_loop':
        assert outputs[0] == outputs[1], (name, 'forms differ')
    return rows


def inventory():
    # Только текст кода: комментарии исключены; строки для этих форм не нужны.
    patterns = {'while': r'\bwhile\b', 'loop': r'\bloop\b',
                'state_full': r'\bS\(\w+\)\s*!?=',
                'port_write_candidate': r'<-', 'port_read_candidate': r'->',
                'guard_explicit': r':\s*\[Guard\]',
                'guard_short': r'(?:^|[;{}])\s*:\s*(?!\[)',
                'invariant': r'\binvariant\b'}
    groups = {}
    for folder in ('examples', 'book/src'):
        files = sorted((ROOT / folder).rglob('*.takt'))
        counts = {}
        for name, pattern in patterns.items():
            found = []
            for path in files:
                code = re.sub(r'//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\])*"', '', path.read_text(), flags=re.S)
                count = len(re.findall(pattern, code, re.M))
                if count:
                    found.append({'path': str(path.relative_to(ROOT)), 'count': count})
            counts[name] = {'occurrences': sum(x['count'] for x in found), 'files': found}
        for kind, direction in (('port_write_statement', '<-'), ('port_read_statement', '->')):
            found = []
            for path in files:
                code = re.sub(r'//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\])*"', '', path.read_text(), flags=re.S)
                ports = re.findall(r'\b(?:in|out|inout)\s+(\w+)\s*:', code)
                count = sum(len(re.findall(r'\b' + re.escape(port) + r'\s*' + direction, code)) for port in ports)
                if count:
                    found.append({'path': str(path.relative_to(ROOT)), 'count': count})
            counts[kind] = {'occurrences': sum(x['count'] for x in found), 'files': found}
        groups[folder] = {'files_total': len(files), 'counts': counts}
    return groups


def boundaries(directory):
    cases = {
        'while_without_condition': (block('while { break; }'), 'c', 'SY-'),
        'shadow_full': (OBSERVER.replace('start Work', 'start Idle').replace('CONDITION', 'S(Press) = Idle'), 'c', 'SE-110'),
        'shadow_short': (OBSERVER.replace('start Work', 'start Idle').replace('CONDITION', 'Press = Idle'), 'c', 'SE-110'),
        'rust_observer_full': (OBSERVER.replace('CONDITION', 'S(Press) = Idle'), 'rust', 'RS-011'),
        'rust_observer_short': (OBSERVER.replace('CONDITION', 'Press = Idle'), 'rust', 'RS-011'),
    }
    results = {}
    for name, (source, target, code) in cases.items():
        path = directory / 'probe.takt'
        path.write_text(source)
        result = subprocess.run([str(TAKTC), 'compile', str(path), '-t', target,
                                 '-o', str(directory / 'boundary-output')],
                                text=True, capture_output=True, cwd=ROOT)
        assert result.returncode == 1 and code in result.stderr, (name, result)
        results[name] = {'source': source, 'exit': result.returncode,
                         'stderr': result.stderr.replace(str(directory), '<tmp>')}
    return results


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='takt-749-', dir='/private/tmp') as tmp:
        directory = Path(tmp)
        result = {name: probe(directory, name, sources)
                  for name, sources in {**PAIRS, **{k: (v,) for k, v in SINGLE.items()}}.items()}
        edges = boundaries(directory)
    print(json.dumps({'boundaries': edges, 'pairs': len(PAIRS), 'single': len(SINGLE), 'probes': result,
                      'inventory': inventory()}, ensure_ascii=False, indent=2))
