// Execute the freshly built WASM C ABI and compare every token with real LSP.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../../..');
const probes = JSON.parse(fs.readFileSync(path.join(__dirname, 'lsp-probes.json')));
(async () => {
  const binary = fs.readFileSync(path.join(process.env.CARGO_TARGET_DIR || '/private/tmp/takt-775-target', 'wasm32-unknown-unknown/debug/takt_wasm.wasm'));
  const {instance} = await WebAssembly.instantiate(binary, {});
  const api = instance.exports;
  const summary = {};
  for (const [name, probe] of Object.entries(probes.probes)) {
    const input = Buffer.from(JSON.stringify({source: probe.source}));
    api.takt_io_reserve(input.length);
    new Uint8Array(api.memory.buffer, api.takt_io_ptr(), input.length).set(input);
    const len = api.takt_tokens(input.length);
    const result = JSON.parse(Buffer.from(api.memory.buffer, api.takt_io_ptr(), len).toString());
    assert.equal(result.ok, true);
    assert.deepEqual(result.token_types, probes.legend.tokenTypes, name);
    assert.deepEqual(result.data, probe.data, name);
    summary[name] = result.data.length / 5;
  }
  fs.writeFileSync(path.join(__dirname, 'wasm-parity.json'), JSON.stringify({ok:true, tokens:summary, binarySha256:require('node:crypto').createHash('sha256').update(binary).digest('hex')}, null, 2)+'\n');
  console.log('PASS fresh WASM equals real LSP:', summary);
})().catch(error => { console.error(error); process.exitCode = 1; });
