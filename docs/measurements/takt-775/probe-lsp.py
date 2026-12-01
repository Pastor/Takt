"""Run against the freshly built local LSP, without user-installed binaries."""
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[3]
OUT = Path(__file__).resolve().parent
asset = json.loads((ROOT / 'editor/syntax-palettes.json').read_text())
sources = {
    'roles': (OUT.parent / 'takt-771/roles.takt').read_text(),
    'main': (OUT.parent / 'takt-771/main.takt').read_text(),
    'shadow': 'fn same(x: u8) -> u8 { return x; } model M { var same: u8 := 0; start S { always { same := 1; } } } start Main = M;',
    'types': 'struct Pair { field: u8 } type Alias = u8; enum Mode { Idle } var p: Pair; start S;',
    'import': 'import { clamp as remote, Level } from "roles.takt"; var x: Level; start S { always { remote(x); } }',
    'incomplete': 'model M { var bit: u8 := 1; fn foo(',
}
sources['blocks'] = 'model Outer { always {} enter {} exit {} model Inner { start S { always {} enter {} exit {} custom {} } } } start Main = Outer;'
for name in ('always', 'enter', 'exit'):
    sources['entity_' + name] = f'fn {name}({name}: u8) -> u8 {{ return {name}; }} model M {{ var {name}: u8 := 0; start S {{ always {{ {name} := 1; }} custom {{}} }} }} start Main = M;'
sources['broken_blocks'] = 'model M { always {} fn broken('
target = Path(os.environ.get('CARGO_TARGET_DIR', '/private/tmp/takt-775-target'))
p = subprocess.Popen([str(target / 'debug/takt-lsp')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)


def send(value):
    body = json.dumps(value).encode()
    p.stdin.write(f'Content-Length: {len(body)}\r\n\r\n'.encode() + body)
    p.stdin.flush()


def response(expected):
    while True:
        headers = {}
        while True:
            line = p.stdout.readline()
            if line == b'\r\n':
                break
            if not line:
                raise RuntimeError('LSP closed')
            key, value = line.decode().split(':', 1)
            headers[key.lower()] = value.strip()
        result = json.loads(p.stdout.read(int(headers['content-length'])))
        if result.get('id') == expected:
            assert 'error' not in result, result
            return result['result']


try:
    send({'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {'processId': None, 'rootUri': OUT.as_uri(), 'capabilities': {}}})
    init = response(1)
    legend = init['capabilities']['semanticTokensProvider']['legend']
    assert legend['tokenTypes'] == asset['tokenTypes']
    assert legend['tokenModifiers'] == asset['tokenModifiers']
    send({'jsonrpc': '2.0', 'method': 'initialized', 'params': {}})
    results = {}
    for name, source in sources.items():
        uri = (OUT / (name + '.takt')).as_uri()
        send({'jsonrpc': '2.0', 'method': 'textDocument/didOpen', 'params': {'textDocument': {'uri': uri, 'languageId': 'takt', 'version': 1, 'text': source}}})
        send({'jsonrpc': '2.0', 'id': 2, 'method': 'textDocument/semanticTokens/full', 'params': {'textDocument': {'uri': uri}}})
        data = response(2)['data']
        assert len(data) % 5 == 0
        rows = []
        line = col = 0
        for i in range(0, len(data), 5):
            dl, dc, length, kind, bits = data[i:i+5]
            line += dl
            col = dc if dl else col + dc
            text = source.splitlines()[line].encode('utf-16-le')[2*col:2*(col+length)].decode('utf-16-le')
            rows.append({'line': line+1, 'col': col, 'text': text, 'type': legend['tokenTypes'][kind], 'modifiers': [m for j, m in enumerate(legend['tokenModifiers']) if bits & (1 << j)]})
        results[name] = {'source': source, 'data': data, 'rows': rows}
    for name in ('always', 'enter', 'exit'):
        found = [(r['type'], r['modifiers']) for r in results['blocks']['rows'] if r['text'] == name]
        assert found == [('keyword', [])] * 2, (name, found)
        found = [(r['type'], r['modifiers']) for r in results['entity_' + name]['rows'] if r['text'] == name]
        expected = [('function', ['declaration']), ('parameter', ['declaration']), ('parameter', []), ('variable', ['declaration'])]
        if name == 'always':
            expected.append(('keyword', []))
        expected.append(('variable', []))
        assert found == expected, (name, found)
    assert [(r['type'], r['modifiers']) for r in results['broken_blocks']['rows'] if r['text'] == 'always'] == [('variable', [])]
    assert [(r['type'], r['modifiers']) for r in results['blocks']['rows'] if r['text'] == 'custom'] == [('variable', [])]
    baseline = json.loads((OUT.parent / 'takt-771/lsp-probes.json').read_text())
    for name in baseline['probes']:
        before = baseline['probes'][name]
        after = results[name]
        assert len(before['data']) == len(after['data'])
        for i, (a, b) in enumerate(zip(before['rows'], after['rows'])):
            if a != b:
                assert a['text'] == b['text'] == 'always', (name, a, b)
                assert a['type'] == 'variable' and b['type'] == 'keyword'
                assert {**a, 'type': 'keyword'} == b
                assert after['data'][i*5:i*5+5] == before['data'][i*5:i*5+3] + [0, 0]
            else:
                assert before['data'][i*5:i*5+5] == after['data'][i*5:i*5+5]
    assert [r for r in results['roles']['rows'] if r['text'] == 'always'] == [{'line': 14, 'col': 8, 'text': 'always', 'type': 'keyword', 'modifiers': []}]
    (OUT / 'lsp-probes.json').write_text(json.dumps({'legend': legend, 'probes': results}, ensure_ascii=False, indent=2)+'\n')
    print('PASS real JSON-RPC:', {k: len(v['data']) // 5 for k, v in results.items()})
finally:
    p.terminate()
    p.wait(timeout=10)
