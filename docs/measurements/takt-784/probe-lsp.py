"""Run against the freshly built local LSP, without user-installed binaries."""
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[3]
OUT = Path(__file__).resolve().parent
asset = json.loads((ROOT / 'editor/syntax-palettes.json').read_text())
complete = (ROOT / 'takt-lang/tests/data/lsp/token_fallback.takt').read_text()
sources = {
    'complete': complete,
    'unfinished': complete + '\nfn unfinished(',
    'broken': 'model M { var t: u8 := ;;; start S {',
}

p = subprocess.Popen([str(Path(os.environ['TAKT_784_TARGET']) / 'debug/takt-lsp')], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)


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
    def roles(name, text):
        return [(r['type'], r['modifiers']) for r in results[name]['rows'] if r['text'] == text]

    assert roles('complete', 'u8') == [('type', [])] * 7
    assert roles('complete', 'Level') == [('type', ['declaration']), ('type', []), ('variable', ['declaration']), ('variable', [])]
    assert roles('complete', 'sensor') == [('variable', ['declaration', 'port', 'input']), ('variable', ['port', 'input'])]
    for name in ['step', 'value']:
        assert roles('complete', name) == [('parameter', ['declaration']), ('parameter', [])]
    for probe in ['unfinished', 'broken']:
        for name in ['u8', 'M']:
            actual = roles(probe, name)
            assert actual and all(r == ('variable', []) for r in actual), (probe, name, actual)
        assert all(r['modifiers'] == [] for r in results[probe]['rows'])
    for name in ['Level', 'bit', 'sensor', 'step', 'value', 'compute', 'S']:
        actual = roles('unfinished', name)
        assert actual and all(r == ('variable', []) for r in actual), (name, actual)
    for text, expected in [('model', 'keyword'), (':=', 'operator'), ('1', 'number'), ('"ok"', 'string'), ('// fallback control', 'comment')]:
        assert roles('unfinished', text) and all(t == expected for t, _ in roles('unfinished', text))
    (OUT / 'lsp-probes.json').write_text(json.dumps({'legend': legend, 'probes': results}, ensure_ascii=False, indent=2)+'\n')
    print('PASS real JSON-RPC:', {k: len(v['data']) // 5 for k, v in results.items()})
finally:
    p.terminate()
    p.wait(timeout=10)
