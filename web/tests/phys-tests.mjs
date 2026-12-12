import assert from "node:assert/strict";
import test from "node:test";
import { readPhys } from "../static/phys/schema.js";
import { readPhysScenario } from "../static/phys/scenario.js";
import { PhysSession } from "../static/phys/session.js";
import { physicalStatus } from "../static/phys/status.js";
import { PhysHistory } from "../static/phys/history.js";

const field = (name, direction, kind = "integer") => ({ name, direction, kind, type: kind === "bool" ? "bool" : "u32", min: "0", max: "4294967295" });
class Controller {
  open() { this.count = 0; this.values = { enable: false, detected: false, running: false, command: 0, count: 0 }; return this.reply(); }
  reply() {
    const ports = [field("enable", "in", "bool"), field("detected", "in", "bool"), field("running", "in", "bool"), field("command", "out"), field("count", "out")];
    const signals = { inputs: [], outputs: [], variables: [] };
    for (const port of ports) signals[port.direction === "in" ? "inputs" : "outputs"].push({ field: port, observation: { value: String(this.values[port.name]) } });
    return { ok: true, ports, signals, frames: [{}], active: [[]], done: false };
  }
  tick(inputs) { Object.assign(this.values, inputs); this.values.command = this.values.enable ? 1 : 0; this.values.count = ++this.count; return this.reply(); }
  close() {}
}
function plan(overrides = {}) {
  return readPhys(JSON.stringify({ format: "takt-phys", version: 1, name: "Conveyor", model: "controller.takt", scenarios: [{ name: "Run", file: "controller_01.json" }], space: { width: 12, height: 3, unit: "m" }, steps: 3000, frequency: 10,
    bodies: [{ id: "load", initial: { x: 0, y: 1 }, shape: { kind: "rect", width: 0.3, height: 0.6 } }],
    drives: [{ id: "motor", body: "load", axis: "x", command: { port: "command" }, positive: 1, negative: 2, speed: 1, min: 0, max: 10, runningInput: "running" }],
    sensors: [{ id: "gate", body: "load", axis: "x", min: 3, max: 4, mode: "pulse", input: "detected" }], ...overrides }));
}
function scenario(events = [], duration = 1) { return readPhysScenario(JSON.stringify({ format: "takt-phys-scenario", version: 1, duration, events: [{ at: 0, inputs: { enable: true } }, ...events] })); }
function run(p, s, frequency) { const session = new PhysSession(p, s, new Controller(), { frequency }); session.open(); while (!session.finished) session.forward(); return session; }

test("phys: time faults split integration independently of controller frequency", () => {
  for (const type of ["jam", "power_loss"]) {
    const events = [{ at: 0.25, faults: [{ id: "failure", target: "motor", type }] }, { at: 0.75, faults: [{ id: "failure", clear: true }] }];
    for (const frequency of [2, 4, 10, 100]) {
      const session = run(plan(), scenario(events), frequency);
      assert.ok(Math.abs(session.current().world.bodies.load.x - 0.5) < 1e-8);
      assert.equal(session.current().ports.command.value, "1");
      assert.equal(session.current().world.faults.length, 0);
    }
  }
});
test("phys: reduction of speed is an equipment state, not a frame delay", () => {
  const events = [{ at: 0.25, faults: [{ id: "slow", target: "motor", type: "speed_factor", value: 0.5 }] }, { at: 0.75, faults: [{ id: "slow", clear: true }] }];
  assert.ok(Math.abs(run(plan(), scenario(events), 2).current().world.bodies.load.x - 0.75) < 1e-9);
});
test("phys: fast body enters and exits between samples without losing the pulse", () => {
  const p = plan(); p.drives[0].speed = 10;
  const session = run(p, scenario(), 1), frame = session.current();
  assert.equal(frame.world.bodies.load.x, 10);
  assert.equal(frame.world.sensors.gate.level, false);
  assert.equal(frame.inputs.detected, true);
  assert.deepEqual(frame.world.sensors.gate.events, [{ kind: "enter", time: 0.3 }, { kind: "leave", time: 0.4 }]);
});
test("phys: a limit contact retains its level after early arrival", () => {
  const p = plan(); p.drives[0].speed = 10; p.drives[0].max = 5;
  Object.assign(p.sensors[0], { min: 5, max: 5, mode: "level" });
  const frame = run(p, scenario(), 1).current();
  assert.equal(frame.world.sensors.gate.level, true); assert.equal(frame.inputs.detected, true);
  assert.deepEqual(frame.world.sensors.gate.events, [{ kind: "enter", time: 0.5 }]);
});
test("phys: a stuck sensor does not stop actual movement", () => {
  const p = plan(); p.drives[0].speed = 10;
  const frame = run(p, scenario([{ at: 0.25, faults: [{ id: "broken", target: "gate", type: "stuck", value: false }] }]), 1).current();
  assert.equal(frame.world.bodies.load.x, 10); assert.equal(frame.inputs.detected, false);
  assert.equal(frame.world.sensors.gate.events.length, 2);
});
test("phys: history restores model, fault cursor and delayed sensor events", async () => {
  const p = plan(); p.drives[0].speed = 5;
  const s = scenario([{ at: 0.25, faults: [{ id: "lag", target: "gate", type: "delay", value: 0.3 }] }, { at: 0.9, faults: [{ id: "lag", clear: true }] }]);
  const session = run(p, s, 10), expected = session.current();
  await session.restore(4);
  assert.equal(session.current().ports.count.value, "4");
  while (!session.finished) session.forward();
  assert.deepEqual(session.current(), expected);
});
test("phys: condition wait has a finite timeout and preserves the last valid state", () => {
  const session = new PhysSession(plan(), scenario([{ when: { port: "detected" }, timeout: 0.2 }], 1), new Controller());
  session.open(); session.forward(); session.forward();
  const previous = session.current();
  assert.throws(() => session.forward(), /timed out/);
  assert.deepEqual(session.current(), previous);
});
test("phys: all states remain addressable beyond debugger history length", () => {
  const session = run(plan(), scenario([], 1.1), 1000);
  assert.ok(session.history.length > 1000); assert.equal(session.history.get(0).index, 0);
  assert.equal(session.history.get(501).index, 501);
});
test("phys: a history data limit stops without silently dropping old frames", () => {
  const history = new PhysHistory(1000); history.append({ index: 0, values: [1] });
  assert.throws(() => history.append({ index: 1, values: ["x".repeat(1000)] }), /history limit/);
  assert.deepEqual(history.get(0), { index: 0, values: [1] });
});
test("phys: descriptions reject executable styling, missing parents and double ownership", () => {
  assert.throws(() => plan({ nodes: [{ id: "evil", shape: { kind: "rect", width: 1, height: 1, fill: "url(https://example.org)" } }] }), /RGB/);
  assert.throws(() => plan({ bodies: [{ id: "bad", parent: "missing", shape: { kind: "rect", width: 1, height: 1 } }] }), /parent/);
  const p = plan(); assert.throws(() => plan({ drives: [...p.drives, { ...p.drives[0], id: "other" }] }), /Two drives/);
  assert.throws(() => readPhysScenario('{"format":"takt-phys-scenario","version":1,"events":[{"when":true}]}'), /range/);
});

test("phys: a removed body can reappear with a new generation and rewind exactly", async () => {
  const p = plan(); p.sensors[0].min = 0; p.sensors[0].max = 1; p.sensors[0].mode = "level";
  const s = scenario([{ at: 0.25, bodies: [{ id: "load", action: "remove" }] }, { at: 0.75, bodies: [{ id: "load", action: "appear" }] }]);
  const session = run(p, s, 10), expected = session.current();
  assert.equal(session.history.get(6).world.bodies.load.active, false);
  assert.equal(session.history.get(6).inputs.detected, false);
  assert.equal(expected.world.bodies.load.generation, 1);
  assert.ok(Math.abs(expected.world.bodies.load.x - 0.25) < 1e-8);
  await session.restore(4); while (!session.finished) session.forward();
  assert.deepEqual(session.current(), expected);
});
test("phys: legacy scenario cannot compete for a physical input", () => {
  const session = new PhysSession(plan(), readPhysScenario('[{"in_ports":{"detected":false}}]'), new Controller());
  assert.throws(() => session.open(), /overwrite physical/);
});


test("phys: status distinguishes command, stopped drive and faulty sensor output", () => {
  const text = (key, values = {}) => `${key}:${Object.entries(values).map(([name, value]) => `${name}=${value}`).join(",")}`;
  const jam = run(plan(), scenario([{ at: 0.25, faults: [{ id: "jam", target: "motor", type: "jam" }] }]), 10);
  const stopped = physicalStatus(jam.plan, [...jam.ports.fields.values()], jam.current(), text, { count: jam.history.length });
  assert.match(stopped, /command=1,speed=0/); assert.match(stopped, /phys.fault.jam/);
  const p = plan(); Object.assign(p.sensors[0], { min: 0.4, max: 0.5, mode: "level" });
  const stuck = run(p, scenario([{ at: 0.25, faults: [{ id: "stuck", target: "gate", type: "stuck", value: false }] }]), 10);
  const status = physicalStatus(p, [...stuck.ports.fields.values()], stuck.history.get(5), text, { count: 6 });
  assert.match(status, /command=1,speed=1/); assert.match(status, /raw=1,signal=0/); assert.match(status, /phys.sensorEntered:time=0.400/);
});

test("phys: a stale delayed level cannot replace a newer sample after recovery", () => {
  const p = plan(); Object.assign(p.sensors[0], { min: 0.4, max: 0.5, mode: "level" });
  const session = run(p, scenario([{ at: 0.1, faults: [{ id: "delay", target: "gate", type: "delay", value: 0.8 }] }, { at: 0.45, faults: [{ id: "delay", clear: true }] }], 1.5), 10);
  assert.equal(session.current().world.sensors.gate.level, false);
  assert.equal(session.current().inputs.detected, false);
  assert.deepEqual(session.current().world.sensors.gate.pending, []);
});
