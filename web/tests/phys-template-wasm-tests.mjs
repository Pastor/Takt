import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { Bridge } from '../static/bridge.js';
import { readPhys } from '../static/phys/schema.js';
import { readPhysScenario } from '../static/phys/scenario.js';
import { BridgeModel, PhysSession } from '../static/phys/session.js';
import { compileTemplate, renderTemplate } from '../static/phys/templates.js';
import { observationSymbols } from '../static/phys/observations.js';

const wasm = process.argv[2] ?? process.env.PHYS_TEST_WASM;
const source = 'in step:u8; out count:u32; var ticks:u32:=0; var fine:float:=1.2345; var items:[u64;2]:={9007199254740993,7}; start Run {always {ticks:=ticks+step;count:=ticks;fine:=fine+0.0001;}ref Run;}';
const caption = 't=${ticks / 10:fixed(1)} · ${items[0]+1} · ${fine:fixed(1)}';
function plan() {
  return readPhys(JSON.stringify({ format: 'takt-phys', version: 1, name: 'Typed captions', model: 'model.takt', scenarios: [{ name: 'Run', file: 'model_run.json' }], space: { width: 10, height: 10, unit: 'm' }, steps: 12, nodes: [{ id: 'caption', shape: { kind: 'text', text: caption } }] }));
}
async function run(scenario = { format: 'takt-phys-scenario', version: 1, duration: 1, events: [{ at: 0, inputs: { step: 3 } }] }) {
  const { instance } = await WebAssembly.instantiate(await readFile(wasm), {});
  const bridge = new Bridge(instance.exports), p = plan(), s = readPhysScenario(JSON.stringify(scenario));
  const model = new BridgeModel(bridge, { source, files: { 'model.takt': source }, scenario: '', frequency: p.frequency, steps: p.steps });
  return new PhysSession(p, s, model);
}
const text = frame => renderTemplate(compileTemplate(caption), observationSymbols(frame.observations));

test('phys template WASM: packed bool input, variable and output normalize and rewind exactly', { skip: !wasm }, async () => {
  const source = 'in bits:[bool;2]; var flags:[bool;2]:=0; out published:[bool;2]; start Run {always {flags:=bits;published:=flags;}ref Run;}';
  const caption = '${bits[0]} / ${flags[1]} / ${published[0]} / ${indexWhere(bits, true) + 1}';
  const p = plan(); p.nodes[0].shape.text = caption;
  const s = readPhysScenario(JSON.stringify({ format: 'takt-phys-scenario', version: 1, events: [0, 1, 2, 3].map((bits, index) => ({ at: index / 20, inputs: { bits } })) }));
  const { instance } = await WebAssembly.instantiate(await readFile(wasm), {});
  const bridge = new Bridge(instance.exports), model = new BridgeModel(bridge, { source, files: { 'model.takt': source }, scenario: '', frequency: p.frequency, steps: p.steps });
  const session = new PhysSession(p, s, model);
  const show = frame => renderTemplate(compileTemplate(caption), observationSymbols(frame.observations));
  try {
    assert.equal(show(session.open()), 'false / false / false / 0');
    for (const expected of ['false / false / false / 0', 'true / false / true / 1', 'false / true / false / 2', 'true / true / true / 1']) assert.equal(show(session.forward()), expected);
    const expected = session.current();
    await session.restore(2); assert.equal(show(session.current()), 'true / false / true / 1');
    session.forward(); session.forward(); assert.deepEqual(session.current(), expected);
    assert.throws(() => session.ports.write({}, 'flags', 1), /Port is absent/);
    assert.equal(bridge.simInputs(model.id, { bits: 4 }, {}).ok, true);
    assert.throws(() => session.observations.capture(bridge.simTick(model.id, 1).signals), /packed|range|width/);
  } finally { session.close(); }
});

test('phys template WASM: packed 64-bit scalar and 65-bit words retain exact high bits', { skip: !wasm }, async () => {
  for (const width of [64, 65]) {
    const source = `in bits:[bool;${width}]; var flags:[bool;${width}]:=0; out published:[bool;${width}]; start Run {always {flags:=bits;published:=flags;}ref Run;}`;
    const caption = '${bits[0]} / ${flags[' + (width - 1) + ']} / ${published[53]} / ${indexWhere(bits, true)}';
    const p = plan(); p.nodes[0].shape.text = caption;
    const bits = width === 64 ? '18446744073709551615' : '[9007199254740993,1]';
    const s = readPhysScenario('[{"in_ports":{"bits":' + bits + '}}]');
    const { instance } = await WebAssembly.instantiate(await readFile(wasm), {});
    const bridge = new Bridge(instance.exports), model = new BridgeModel(bridge, { source, files: { 'model.takt': source }, scenario: s.legacy, frequency: p.frequency, steps: p.steps });
    const session = new PhysSession(p, s, model);
    const show = frame => renderTemplate(compileTemplate(caption), observationSymbols(frame.observations));
    try {
      assert.equal(show(session.open()), 'false / false / false / -1');
      assert.equal(show(session.forward()), 'true / true / true / 0');
      const expected = session.current();
      await session.restore(0); assert.equal(show(session.current()), 'false / false / false / -1');
      session.forward(); assert.deepEqual(session.current(), expected);
    } finally { session.close(); }
  }
});

test('phys template WASM: actual variables, ports, huge integers and exact rewind', { skip: !wasm }, async () => {
  const session = await run();
  try {
    session.open();
    for (let index = 0; index < 5; index++) session.forward();
    const expected = session.current();
    assert.equal(expected.ports.count.value, '15');
    assert.equal(text(expected), 't=1.5 · 9007199254740994 · 1.2');
    await session.restore(3);
    assert.equal(session.current().observations.ticks.observation.value, '9');
    assert.equal(text(session.current()), 't=0.9 · 9007199254740994 · 1.2');
    session.forward(); session.forward();
    assert.deepEqual(session.current().observations, expected.observations);
    assert.equal(text(session.current()), text(expected));
    assert.throws(() => session.ports.write({}, 'ticks', 99), /Port is absent/);
  } finally { session.close(); }
});
test('phys template WASM: replay compares readonly values beyond rounded text', { skip: !wasm }, async () => {
  const session = await run();
  try {
    session.open(); for (let index = 0; index < 5; index++) session.forward();
    const get = session.history.get.bind(session.history), changed = structuredClone(get(3));
    changed.observations.fine.observation.value = String(Number(changed.observations.fine.observation.value) + 0.000001);
    assert.equal(text(changed), text(get(3)), 'formatting alone cannot detect this change');
    session.history.get = index => index === 3 ? changed : get(index);
    await assert.rejects(session.restore(3), /Reference replay differs/);
  } finally { session.close(); }
});
test('phys template WASM: readonly names do not become physical scenario inputs', { skip: !wasm }, async () => {
  const session = await run({ format: 'takt-phys-scenario', version: 1, events: [{ at: 0, inputs: { ticks: 99 } }] });
  try { assert.throws(() => session.open(), /Port is absent/); }
  finally { session.close(); }
});

test('phys template WASM: positive and signed drawing keep world, observations and feedback', { skip: !wasm }, async () => {
  const controller = 'in detected:bool;out command:u8;start Run {always {command:=1;}ref Run;}';
  const base = { format: 'takt-phys', version: 1, name: 'Projection', model: 'model.takt', scenarios: [{ name: 'Run', file: 'model_run.json' }], space: { width: 10, height: 3, unit: 'm' }, frequency: 20, steps: 30,
    bodies: [{ id: 'load', initial: { x: 0, y: 1 }, shape: { kind: 'rect', width: 0.3, height: 0.6 } }],
    drives: [{ id: 'motor', body: 'load', axis: 'x', command: { port: 'command' }, positive: 1, negative: 2, speed: 1, min: 0, max: 10 }],
    sensors: [{ id: 'sensor', body: 'load', axis: 'x', min: 0.2, max: 0.4, mode: 'level', input: 'detected' }],
    nodes: [{ id: 'caption', shape: { kind: 'text', text: 'Command ${command}' } }] };
  const decorated = structuredClone(base);
  decorated.presentation = { camera: { scale: 75, origin: { x: 15, y: 400 } }, clips: [{ id: 'window', parent: 'load', shape: { kind: 'rect', width: 3, height: 2 } }] };
  decorated.bodies[0].drawing = { scale: { x: 9 }, offset: { x: 12, y: -3 }, shape: { kind: 'rect', width: 3, height: 2 } };
  decorated.nodes = [{ id: 'caption', parent: 'load', clip: 'window', shape: { kind: 'text', text: 'Command ${command}' } }];
  const negativeX = structuredClone(decorated), negativeXY = structuredClone(decorated);
  negativeX.bodies[0].drawing.scale = { x: -9 };
  negativeXY.bodies[0].drawing.scale = { x: -9, y: -2 };
  const sessions = [];
  try {
    for (const input of [base, decorated, negativeX, negativeXY]) {
      const { instance } = await WebAssembly.instantiate(await readFile(wasm), {});
      const p = readPhys(JSON.stringify(input)), bridge = new Bridge(instance.exports);
      const model = new BridgeModel(bridge, { source: controller, files: { 'model.takt': controller }, scenario: '', frequency: p.frequency, steps: p.steps });
      const s = new PhysSession(p, readPhysScenario(JSON.stringify({ format: 'takt-phys-scenario', version: 1, duration: 1, events: [] })), model);
      s.open(); sessions.push(s);
    }
    for (let index = 0; index < 15; index++) {
      const frames = sessions.map(session => session.forward());
      for (const frame of frames.slice(1)) {
        assert.deepEqual(frame.world, frames[0].world);
        assert.deepEqual(frame.ports, frames[0].ports);
        assert.deepEqual(frame.observations, frames[0].observations);
      }
    }
    await Promise.all(sessions.map(session => session.restore(4)));
    for (const session of sessions.slice(1)) {
      assert.deepEqual(session.current().world, sessions[0].current().world);
      assert.deepEqual(session.current().ports, sessions[0].current().ports);
      assert.deepEqual(session.current().observations, sessions[0].current().observations);
    }
  } finally { sessions.forEach(session => session.close()); }
});
