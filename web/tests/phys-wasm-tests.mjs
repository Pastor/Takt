import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { Bridge } from "../static/bridge.js";
import { readPhys } from "../static/phys/schema.js";
import { readPhysScenario } from "../static/phys/scenario.js";
import { BridgeModel, PhysSession } from "../static/phys/session.js";

const wasm = process.argv[2] ?? process.env.PHYS_TEST_WASM;
const source = `in enable: bool; in detected: bool; in running: bool;
out command: u8; out count: u32; var total: u32 := 0;
start Run { always { total := total + 1; count := total; if enable { command := 1; } else { command := 0; } } ref Run: 1 = 1; }`;
function description() { return readPhys(JSON.stringify({ format: "takt-phys", version: 1, name: "Physical conveyor", model: "controller.takt", scenarios: [{ name: "Move", file: "controller_01.json" }], space: { width: 12, height: 3, unit: "m" }, frequency: 10, steps: 3000,
  bodies: [{ id: "load", initial: { x: 0, y: 1 }, shape: { kind: "rect", width: 0.3, height: 0.6 } }],
  drives: [{ id: "motor", body: "load", axis: "x", command: { port: "command" }, positive: 1, negative: 2, speed: 1, min: 0, max: 10, runningInput: "running" }],
  sensors: [{ id: "gate", body: "load", axis: "x", min: 0.4, max: 0.5, mode: "pulse", input: "detected" }] })); }
async function session(events = [], frequency = 10, raw = null) {
  const { instance } = await WebAssembly.instantiate(await readFile(wasm), {});
  const bridge = new Bridge(instance.exports);
  const plan = description(), scenario = readPhysScenario(raw ?? JSON.stringify({ format: "takt-phys-scenario", version: 1, duration: 1, events: [{ at: 0, inputs: { enable: true } }, ...events] }));
  const model = new BridgeModel(bridge, { source, files: { "controller.takt": source }, scenario: scenario.legacy, frequency, steps: plan.steps });
  const result = new PhysSession(plan, scenario, model, { frequency }); result.open(); return result;
}

test("phys WASM: model and environment execute the same timed faults at different frequencies", { skip: !wasm }, async () => {
  for (const frequency of [2, 10, 100]) {
    const run = await session([{ at: 0.25, faults: [{ id: "jammed", target: "motor", type: "jam" }] }, { at: 0.75, faults: [{ id: "jammed", clear: true }] }], frequency);
    try {
      while (!run.finished) run.forward();
      assert.ok(Math.abs(run.current().world.bodies.load.x - 0.5) < 1e-8);
      assert.equal(run.current().ports.command.value, "1");
      assert.equal(run.current().ports.count.value, String(run.cursor));
    } finally { run.close(); }
  }
});
test("phys WASM: step back reconstructs hidden model variables and replays fault history", { skip: !wasm }, async () => {
  const run = await session([{ at: 0.25, faults: [{ id: "loss", target: "motor", type: "power_loss" }] }, { at: 0.75, faults: [{ id: "loss", clear: true }] }]);
  try {
    while (!run.finished) run.forward();
    const expected = run.current(); await run.restore(3);
    assert.equal(run.current().ports.count.value, "3");
    while (!run.finished) run.forward(); assert.deepEqual(run.current(), expected);
  } finally { run.close(); }
});
test("phys WASM: a failed legacy guard preserves the last valid physical state", { skip: !wasm }, async () => {
  const run = await session([], 10, '[{"in_ports":{"enable":true}},{},{"guard":{"out":{"command":0}}}]');
  try {
    run.forward(); run.forward(); const before = run.current();
    assert.throws(() => run.forward()); assert.deepEqual(run.current(), before);
    await run.restore(1); assert.equal(run.current().ports.count.value, "1");
  } finally { run.close(); }
});

test("phys WASM: array and packed feedback preserve other input cells", { skip: !wasm }, async () => {
  const { instance } = await WebAssembly.instantiate(await readFile(wasm), {});
  const bridge = new Bridge(instance.exports);
  const grouped = `inout sensors: [u8; 2]; out commands: [u8; 2]; out observed: u8;
    start Run { always { commands[0] := 1; commands[1] := 0; observed := sensors[0]; } ref Run: 1 = 1; }`;
  const plan = description();
  plan.drives[0].command = { port: "commands", index: [0] };
  plan.drives[0].runningInput = { port: "sensors", index: [1], bit: 0 };
  plan.sensors[0].input = { port: "sensors", index: [0], bit: 2 };
  const scenario = readPhysScenario(JSON.stringify({ format: "takt-phys-scenario", version: 1, duration: 1, events: [] }));
  const run = new PhysSession(plan, scenario, new BridgeModel(bridge, { source: grouped, frequency: 10, steps: 3000 }));
  try {
    run.open(); while (!run.finished) run.forward();
    assert.ok(Math.abs(run.current().world.bodies.load.x - 1) < 1e-8);
    assert.equal(run.history.get(5).inputs.sensors[0], 4);
    assert.equal(run.history.get(5).inputs.sensors[1], 1);
    await run.restore(5); assert.equal(run.current().ports.observed.value, "4");
  } finally { run.close(); }
});

test("phys WASM: repeated model instances refuse ambiguous physical bindings", { skip: !wasm }, async () => {
  const { instance } = await WebAssembly.instantiate(await readFile(wasm), {});
  const bridge = new Bridge(instance.exports);
  const repeated = "model Motor { out command: u8; start Run { always { command := 1; } ref Run: 1 = 1; } } start Main = Motor | Motor;";
  const plan = description(); plan.sensors = []; delete plan.drives[0].runningInput;
  const run = new PhysSession(plan, readPhysScenario('{"format":"takt-phys-scenario","version":1,"duration":1,"events":[]}'), new BridgeModel(bridge, { source: repeated, frequency: 10, steps: 3000 }));
  try { assert.throws(() => run.open(), /ambiguous/); } finally { run.close(); }
});
