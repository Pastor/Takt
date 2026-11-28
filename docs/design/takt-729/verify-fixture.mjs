// Проверка версии и SHA до проверки клиента: имя каталога не доказывает содержимое WASM.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
const dir = process.argv[2];
assert.ok(dir, "node verify-fixture.mjs <каталог wasm/0.63.0 с manifest.json>");
const manifest = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
assert.equal(manifest.takt_lang, "0.63.0");
assert.equal(manifest.language, "0.19.0");
const expected = [
  ["takt.wasm", "6e71e3013292bd90ab79cb2a8fdaf6648934960a44fd868769791ce316a089e4", manifest.sha256],
  ["takt-export.wasm", "4290365ef8f431a8c664ddb19596be004ed816913ae004b93118b448d09cb7d6", manifest.export.sha256],
];
for (const [name, sha256, declared] of expected) {
  const bytes = await readFile(path.join(dir, name));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256, name);
  assert.equal(declared, sha256, "manifest: " + name);
  const { instance: { exports: wasm } } = await WebAssembly.instantiate(bytes, {});
  const length = wasm.takt_version();
  const version = JSON.parse(new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, wasm.takt_io_ptr(), length)));
  assert.equal(version.takt_lang, manifest.takt_lang, name);
  assert.equal(version.language, manifest.language, name);
  console.log(JSON.stringify({ name, sha256, size: bytes.length, version }));
}
