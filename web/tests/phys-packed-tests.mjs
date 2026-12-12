import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Bridge } from "../static/bridge.js";
import { stringifyExact, EXACT_JSON_LIMITS } from "../static/exact-json.js";
import { PhysPorts } from "../static/phys/values.js";
import { BridgeModel, PhysSession } from "../static/phys/session.js";
import { readPhys } from "../static/phys/schema.js";
import { readPhysScenario } from "../static/phys/scenario.js";

const wasm = process.argv[2] ?? process.env.PHYS_TEST_WASM;
function field(size, kind = "bool", direction = "in") {
  return { name: "bits", kind: "composite", type: `[${kind};${size}]`, direction, array_len: size,
    children: Array.from({ length: size }, (_, index) => ({ name: String(index), kind, type: kind, direction })) };
}
function view(type, observation) {
  return new PhysPorts([type], { inputs: [{ id: "one", source_name: "bits", observation }] });
}
test("phys packed ports: bit/index reads and accumulated feedback preserve other bits", () => {
  for (const kind of ["bool", "bit"]) for (const value of [0, 1, 2, 3]) {
    const ports = view(field(2, kind), { value: String(value) });
    assert.equal(ports.read({ port: "bits", bit: 0 }), Boolean(value & 1));
    assert.equal(ports.read({ port: "bits", index: [1] }), kind === "bool" ? Boolean(value & 2) : (value >> 1) & 1);
    const inputs = {}; ports.write(inputs, { port: "bits", bit: 0 }, true);
    ports.write(inputs, { port: "bits", index: [1] }, false);
    assert.equal(inputs.bits, 1);
    assert.throws(() => ports.read({ port: "bits", bit: 2 }), /outside/);
    assert.throws(() => ports.write({}, { port: "bits", index: [2] }, true), /outside/);
    assert.throws(() => ports.write({}, { port: "bits", bit: 0 }, 2), /boolean or bit/);
  }
  assert.throws(() => view(field(2, "bool", "out"), { value: "0" }).write({}, { port: "bits", bit: 0 }, true), /direction/);
});
test("phys packed ports: declared widths and canonical scalar/word observations are strict", () => {
  for (const value of ["4", "-1", "01", "1.0", "NaN", "1e2"]) assert.throws(() => view(field(2), { value }).read({ port: "bits", bit: 0 }));
  const wide = { value: "words", members: [{ name: "[0]", value: "18446744073709551615" }, { name: "[1]", value: "1" }] };
  const ports = view(field(65), wide), input = {};
  assert.equal(ports.read({ port: "bits", index: [64] }), true);
  ports.write(input, { port: "bits", bit: 0 }, false);
  assert.deepEqual(input.bits, ["18446744073709551614", 1]);
  assert.doesNotThrow(() => JSON.stringify(input));
  for (const members of [wide.members.slice(0, 1), [wide.members[0], { name: "[1]", value: "2" }], [wide.members[0], { name: "[0]", value: "1" }]]) {
    assert.throws(() => view(field(65), { value: "words", members }).read({ port: "bits", bit: 0 }));
  }
  const numeric = field(2); numeric.children = numeric.children.map(child => ({ ...child, kind: "integer", type: "u8" }));
  assert.throws(() => view(numeric, { value: "0" }).read({ port: "bits", index: [0] }), /shape/);
  assert.throws(() => view({ name: "bits", kind: "composite", children: [{ kind: "bool" }] }, { value: "0" }).read({ port: "bits" }), /unsupported/);
});
test("exact physical JSON: integers are exact literals while names and strings stay escaped", () => {
  const data = { 'quote"\n': "18446744073709551615", value: 18446744073709551615n, words: [1n, 2n], text: "__raw__\"},\"injected\":true" };
  const text = stringifyExact(data);
  assert.match(text, /"value":18446744073709551615/);
  assert.equal(JSON.parse(text)['quote"\n'], data['quote"\n']);
  assert.equal(JSON.parse(text).text, data.text);
  assert.equal(JSON.parse(text).injected, undefined);
  assert.equal(stringifyExact({ small: 1, fraction: 0.5, text: "value", bool: true }), JSON.stringify({ small: 1, fraction: 0.5, text: "value", bool: true }));
});
test("exact physical JSON: unsafe Numbers, cycles, nondata and resource overflow fail", () => {
  const cycle = {}; cycle.self = cycle;
  let getterCalled = false;
  const accessor = {}; Object.defineProperty(accessor, "value", { enumerable: true, get() { getterCalled = true; return 1; } });
  for (const value of [Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, undefined, () => 1, Symbol("x"), new Date(), cycle, accessor, Array(2), 1n << 4096n, Array(EXACT_JSON_LIMITS.nodes + 1).fill(0)]) assert.throws(() => stringifyExact(value));
  let deep = 0; for (let index = 0; index < 18; index++) deep = [deep];
  assert.throws(() => stringifyExact(deep), /complexity/);
  assert.equal(getterCalled, false);
});

async function bridge() {
  const { instance } = await WebAssembly.instantiate(await readFile(wasm), {});
  return new Bridge(instance.exports);
}
test("phys packed WASM: actual input/inout/output reads and feedback preserve bit storage", { skip: !wasm }, async () => {
  const native = await bridge();
  const source = "in bits:[bool;2]; inout shared:[bool;2]; out published:[bool;2]; var private_value:u8:=0; start Run {always{published:=bits;}ref Run;}";
  const model = new BridgeModel(native, { source, steps: 20 });
  const opened = model.open(), ports = new PhysPorts(opened.ports, opened.signals);
  try {
    for (const value of [0, 1, 2, 3]) {
      const reply = model.tick({ bits: value, shared: value }); ports.observe(reply.signals);
      for (const name of ["bits", "shared", "published"]) {
        assert.equal(ports.read({ port: name, bit: 0 }), Boolean(value & 1));
        assert.equal(ports.read({ port: name, index: [1] }), Boolean(value & 2));
      }
      const inputs = {}; ports.write(inputs, { port: "bits", bit: 0 }, true); ports.write(inputs, { port: "shared", index: [1] }, false);
      const changed = model.tick(inputs); ports.observe(changed.signals);
      assert.equal(ports.read({ port: "published" }), value | 1);
      assert.equal(ports.read({ port: "shared" }), value & 1);
    }
    assert.throws(() => model.tick({ published: 1 }), /not writable/);
    assert.throws(() => model.tick({ private_value: 1 }), /not writable/);
    assert.throws(() => native.simInputs(opened.id, { bits: 1n }, {}), /BigInt/);
    assert.equal(native.simInputs(opened.id, { bits: 2 }, {}).ok, true, "ordinary legacy JSON call stays available");
  } finally { model.close(); }
});
test("phys packed WASM: real 64/65-bit sessions retain exact history and rewind/continue", { skip: !wasm }, async () => {
  for (const { size, indexed } of [{ size: 64 }, { size: 65 }, { size: 65, indexed: true }]) {
    const native = await bridge();
    const source = `in sensors:[bool;${size}]; out seen:[bool;${size}]; out high:u8; start Run {always{seen:=sensors;if sensors[${size - 1}] {high:=1;}else{high:=0;}}ref Run;}`;
    let sensors = [{ id: "low", body: "load", axis: "x", min: 0, max: 2, mode: "level", input: { port: "sensors", bit: 0 } },
      { id: "high", body: "load", axis: "x", min: 0, max: 2, mode: "level", input: { port: "sensors", bit: 63 } }];
    if (size === 65) sensors.push({ id: "last", body: "load", axis: "x", min: 0, max: 2, mode: "level", input: { port: "sensors", bit: 64 } });
    if (indexed) sensors = [{ id: "last", body: "load", axis: "x", min: 0, max: 2, mode: "level", input: { port: "sensors", index: [64] } }];
    const plan = readPhys(JSON.stringify({ format: "takt-phys", version: 1, name: "Packed feedback", model: "controller.takt", scenarios: [{ name: "Run", file: "run.json" }], space: { width: 3, height: 3, unit: "m" }, frequency: 10, steps: 8,
      bodies: [{ id: "load", initial: { x: 1, y: 1 }, shape: { kind: "rect", width: 0.3, height: 0.6 } }], sensors }));
    const events = indexed ? [] : [{ at: 0.1, faults: [{ id: "off", target: "low", type: "stuck", value: false }] }, { at: 0.2, faults: [{ id: "off", clear: true }] }];
    const scenario = readPhysScenario(JSON.stringify({ format: "takt-phys-scenario", version: 1, duration: 0.3, events }));
    const run = new PhysSession(plan, scenario, new BridgeModel(native, { source, frequency: 10, steps: 8 }));
    try {
      run.open(); while (!run.finished) run.forward();
      assert.equal(run.ports.read({ port: "seen", index: [size - 1] }), true);
      assert.equal(run.ports.read({ port: "high" }), 1);
      assert.doesNotThrow(() => JSON.stringify(run.current()));
      if (!indexed) assert.equal(typeof (size === 64 ? run.history.get(1).inputs.sensors : run.history.get(1).inputs.sensors[0]), "string");
      else assert.deepEqual(run.history.get(1).inputs.sensors, [0, 1]);
      const expected = run.current(); await run.restore(1);
      while (!run.finished) run.forward(); assert.deepEqual(run.current(), expected);
    } finally { run.close(); }
  }
});
