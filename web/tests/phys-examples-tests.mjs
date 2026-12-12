import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Bridge } from "../static/bridge.js";
import { readPhys } from "../static/phys/schema.js";
import { readPhysScenario } from "../static/phys/scenario.js";
import { BridgeModel, PhysSession } from "../static/phys/session.js";

const wasm = process.argv[2] ?? process.env.PHYS_TEST_WASM;
async function execute(plan, root, scenarioFile) {
  const { instance } = await WebAssembly.instantiate(await readFile(wasm), {});
  const files = Object.fromEntries(await Promise.all((await readdir(root)).filter(name => name.endsWith(".takt")).map(async name => [name, await readFile(join(root, name), "utf8")])));
  const scenario = readPhysScenario(await readFile(join(root, scenarioFile), "utf8"));
  const model = new BridgeModel(new Bridge(instance.exports), { source: files[plan.model], files, scenario: scenario.legacy ?? "", frequency: plan.frequency, steps: plan.steps });
  const run = new PhysSession(plan, scenario, model); run.open();
  try { while (!run.finished) run.forward(); return run.current(); }
  finally { run.close(); }
}
for (const [folder, scene, expected] of [["conveyor", "controller.takt-phys", 11.5], ["rotary", "rotary.takt-phys", 360]]) test(`phys example: ${folder} uses the shared physical engine`, { skip: !wasm }, async () => {
  const root = new URL(`../../examples/phys/${folder}/`, import.meta.url).pathname;
  const plan = readPhys(await readFile(join(root, scene), "utf8"));
  for (const scenario of plan.scenarios) {
    const frame = await execute(plan, root, scenario.file);
    if (folder === "conveyor" && scenario.file.includes("faults")) assert.equal(frame.world.bodies.load.x, expected);
    if (folder === "conveyor" && scenario.file.includes("run")) { assert.equal(frame.world.bodies.load.generation, 1); assert.equal(frame.ports.detected_count.value, "2"); }
    if (folder === "rotary") assert.ok(Math.abs(frame.world.bodies.hub.angle - expected) < 0.001);
  }
});

// Optional compatibility fixtures are provided by their existing project archives,
// rather than duplicating their sources in this feature's tests.
for (const [name, env, scene, scenario] of [["elevator", "PHYS_ELEVATOR_FIXTURE", "elevator.takt-phys", "elevator_01_single.json"], ["stacker", "PHYS_STACKER_FIXTURE", "stacker.takt-phys", "stacker_19_long_shift.json"]]) test(`phys adapter: ${name} observes the existing controller without a second integrator`, { skip: !wasm || !process.env[env] }, async () => {
  const plan = readPhys(await readFile(new URL(`../../examples/phys/adapters/${scene}`, import.meta.url), "utf8"));
  const frame = await execute(plan, process.env[env], scenario);
  assert.ok(frame.done); assert.deepEqual(frame.world.drives, {});
  if (name === "elevator") { assert.equal(frame.modelTime.unit, "s"); assert.equal(frame.modelTime.value, Number(frame.ports.simulation_time_ticks.value) * 0.1); }
  assert.throws(() => readPhys(JSON.stringify({ ...plan, drives: [{ id: "illegal", body: plan.bodies[0].id, axis: "y", command: { port: "command" }, positive: 1, negative: 2, speed: 1, min: 0, max: 100 }] })), /observed and integrated/);
});
