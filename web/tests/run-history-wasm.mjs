// Контракт кадров проверяется на настоящем модуле, включая прежнюю сборку.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Bridge } from "../static/bridge.js";
const { instance } = await WebAssembly.instantiate(await readFile(process.argv[2]), {});
const bridge = new Bridge(instance.exports);
const source = `model Meter {
 in level: u8; out observed: u8;
 start Idle { always { observed := level; } ref Run: level > 0; }
 state Run { always { observed := level; } ref Idle; }
}
start Main = Meter | Meter;`;
const opened = bridge.simOpen(source, '', 0, {}, 20);
assert.equal(opened.ok, true, JSON.stringify(opened));
const input = opened.signals.inputs[0].field.name;
assert.equal(bridge.simInputs(opened.id, {[input]: 9}, {}).ok, true);
const batch = bridge.simTick(opened.id, 3, { record: true });
assert.equal(batch.ok, true);
assert.equal(batch.frames?.length, 3, 'каждый такт порции должен иметь полный снимок');
assert.equal(batch.frames[0].signals.inputs[0].value, '9');
assert.equal(batch.frames[0].signals.inputs[1].value, '0');
assert.ok(batch.frames.flatMap(f=>f.transitions).some(t=>t.from==='Idle'&&t.to==='Run'&&t.path[0].step===1));
assert.ok(batch.frames.flatMap(f=>f.transitions).every(t=>t.path[0].step===1));
assert.equal(batch.recorded.length,3);
assert.deepEqual(batch.frames.at(-1).signals,batch.signals);
bridge.simClose(opened.id);
console.log('Кадры порции, разные экземпляры, переходы и запись: PASS');
