import assert from 'node:assert/strict';
import test from 'node:test';
import { compileTemplate, renderTemplate } from '../static/phys/templates.js';
import { PhysObservations, observationSymbols, observationValue } from '../static/phys/observations.js';
import { readPhys } from '../static/phys/schema.js';
import { drawingColor, validateDrawing } from '../static/phys/presentation.js';

const render = (source, values = {}, formats) => renderTemplate(compileTemplate(source), values, formats);
const scalar = (name, value, owner = 'System', kind = 'integer') => ({ id: owner + ':' + name, source_name: owner + '::' + name, condition_field: { name: '@1:' + name, kind, type: kind === 'bool' ? 'bool' : 'u64', direction: 'in' }, observation: { value: String(value) } });
function plan(text) {
  return readPhys(JSON.stringify({ format: 'takt-phys', version: 1, name: 'Example', model: 'model.takt', scenarios: [{ name: 'Run', file: 'model_run.json' }], space: { width: 10, height: 10, unit: 'm' }, nodes: [{ id: 'caption', visible: false, shape: { kind: 'text', text } }] }));
}

test('phys templates: precedence, parentheses, arrays and fractional model time', () => {
  assert.equal(render('t=${ticks / 10:fixed(1)} c, ${(3 + 4) * -2}, ${items[index + 1]}', { ticks: 192, items: [2, 7], index: 0 }), 't=19.2 c, -14, 7');
  assert.equal(render('${min(items)} / ${max(3, 8)} / ${abs(-7)} / ${round(1.5)} / ${floor(-1.2)} / ${ceil(-1.2)}', { items: [4, 2, 8] }), '2 / 8 / 7 / 2 / -2 / -1');
  assert.equal(render('${-1.9:int} / ${0.25:percent} / ${System::value}', { 'System::value': 12 }), '-1 / 25.0% / 12');
  assert.equal(render('${state:label(states)}', { state: 2 }, { states: { 2: 'Moving' } }), 'Moving');
});
test('phys templates: large integer operations never silently round', () => {
  assert.equal(render('${value + 1}', { value: 9007199254740993n }), '9007199254740994');
  assert.equal(render('${value / 3}', { value: 9007199254740993n }), '3002399751580331');
  assert.equal(render('${value:fixed(2)}', { value: 9007199254740993n }), '9007199254740993.00');
  assert.throws(() => render('${value / 2}', { value: 9007199254740993n }), /precision/);
  assert.throws(() => render('${value + 0.5}', { value: 9007199254740993n }), /integer/);
  assert.throws(() => render('${value * value}', { value: 1n << 200n }), /range/);
  assert.throws(() => render('${1e30}'), /unsafe/);
});
test('phys templates: invalid names, indexes, types and arithmetic fail explicitly', () => {
  for (const source of ['${missing}', '${items[-1]}', '${items[2]}', '${items[0.5]}', '${flag + 1}', '${1 / 0}', '${1 % 0}', '${items}']) {
    assert.throws(() => render(source, { items: [1, 2], flag: true }), /Text template/);
  }
  assert.throws(() => render('${1:noSuchFormat}'), /unknown format/);
  assert.throws(() => render('${1:label(missing)}'), /unknown label/);
});
test('phys templates: no JavaScript, prototype access, HTML interpretation or assignment', () => {
  for (const source of ['${globalThis.alert(1)}', '${items.constructor}', '${value = 1}', '${new Function(1)}', '${eval(1)}', '${items[0]; 1}', '${__proto__.polluted}']) assert.throws(() => render(source), /Text template/);
  assert.equal(render('<img src=x onerror=alert(1)>'), '<img src=x onerror=alert(1)>');
});
test('phys templates: source, AST, depth and output limits are enforced', () => {
  assert.throws(() => compileTemplate('x'.repeat(513)), /length/);
  assert.throws(() => compileTemplate('${' + '('.repeat(18) + '1' + ')'.repeat(18) + '}'), /nesting/);
  assert.throws(() => compileTemplate('${' + Array(130).fill('1').join('+') + '}'), /complexity|nesting/);
  assert.throws(() => render('x'.repeat(129)), /output length/);
  assert.throws(() => render('${max(values)}', { values: Array(257).fill(1) }), /collection/);
});
test('phys observations: readonly variables and ports use semantic identity, not captions', () => {
  const source = plan('${ticks / 10:fixed(1)} / ${Worker::hidden + 1}');
  const signals = { outputs: [scalar('ticks', 192)], variables: [scalar('hidden', 7, 'Worker')] };
  const observation = new PhysObservations(source, signals);
  assert.equal(render(source.nodes[0].shape.text, observationSymbols(observation.snapshot())), '19.2 / 8');
  assert.deepEqual(Object.keys(observation.snapshot()).sort(), ['Worker::hidden', 'ticks']);
  assert.equal('write' in observation, false);
  assert.equal('fields' in observation, false);
});
test('phys observations: invisible nodes still bind names and validate types/indexes', () => {
  assert.throws(() => new PhysObservations(plan('${missing}'), { outputs: [] }), /Unknown presentation/);
  assert.throws(() => new PhysObservations(plan('${flag + 1}'), { variables: [scalar('flag', true, 'System', 'bool')] }), /numeric/);
  assert.throws(() => new PhysObservations(plan('${same}'), { variables: [scalar('same', 1, 'Left'), scalar('same', 2, 'Right')] }), /Ambiguous/);
  assert.throws(() => new PhysObservations(plan('${Shared::same}'), { variables: [{ ...scalar('same', 1, 'Shared'), id: 'one' }, { ...scalar('same', 2, 'Shared'), id: 'two' }] }), /Ambiguous/);
});
test('phys presentation: layer, camera, clipping and aggregation reject malformed data', () => {
  const source = plan('Static');
  for (const mutate of [
    p => p.presentation = { camera: { scale: 0, origin: { x: 0, y: 0 } } },
    p => p.nodes[0].layer = 1.2,
    p => p.nodes[0].clip = 'absent',
    p => p.nodes[0].shape.fill = 'url(https://example.com/x)',
    p => p.nodes[0].repeat = { count: 128, limit: 128, maxVisible: 129 },
    p => p.presentation = { formats: { arbitrary: { 1: '<script>' } }, unknown: true },
    p => p.nodes[0].shape = { kind: 'arrow', width: 8, height: 14, direction: 'url(x)' },
    p => p.nodes[0].shape = { kind: 'arrow', width: -8, height: 14, direction: 'up' },
  ]) {
    const copy = structuredClone(source); mutate(copy); assert.throws(() => readPhys(JSON.stringify(copy)));
  }
  const copy = structuredClone(source); copy.nodes[0].repeat = { count: 128, limit: 128, maxVisible: 7 };
  assert.equal(readPhys(JSON.stringify(copy)).nodes[0].repeat.limit, 128);
  for (const direction of ['up', 'down', 'left', 'right']) {
    const arrow = structuredClone(source); arrow.nodes[0].shape = { kind: 'arrow', width: 8, height: 14, direction };
    assert.equal(readPhys(JSON.stringify(arrow)).nodes[0].shape.direction, direction);
  }
});

test('phys presentation: signed drawing coordinates retain the bounded nonzero scale', () => {
  for (const axis of ['x', 'y']) {
    for (const value of [-1e6, -1, -1e-6, 1e-6, 1, 1e6]) {
      const source = plan('Static');
      source.bodies = [{ id: 'load', initial: { x: 2, y: 3 }, shape: { kind: 'rect', width: 1, height: 2 }, drawing: { scale: { [axis]: value }, offset: { x: 0, y: 0 } } }];
      const parsed = readPhys(JSON.stringify(source));
      assert.equal(parsed.bodies[0].drawing.scale[axis], value);
      assert.deepEqual(parsed.bodies[0].initial, { x: 2, y: 3 });
      assert.deepEqual(parsed.bodies[0].shape, { kind: 'rect', width: 1, height: 2 });
    }
    for (const value of [0, -0, 1e-7, -1e-7, 1e6 + 1, -1e6 - 1, NaN, Infinity, -Infinity, '1']) {
      assert.throws(() => validateDrawing({ drawing: { scale: { [axis]: value } } }, new Set(), 'body.load'), /supported range|scale/);
    }
  }
});

test('phys presentation: signed projection does not relax camera or shape dimensions', () => {
  for (const mutate of [
    p => p.presentation = { camera: { scale: -1, origin: { x: 0, y: 0 } } },
    p => p.bodies = [{ id: 'load', shape: { kind: 'rect', width: -1, height: 2 } }],
    p => p.bodies = [{ id: 'load', shape: { kind: 'circle', radius: -1 } }],
  ]) {
    const source = plan('Static'); mutate(source);
    assert.throws(() => readPhys(JSON.stringify(source)));
  }
});

test('phys templates: filtered arrays use an explicit FIFO order, not physical IDs', () => {
  const values = { states: [1, 1, 2, 1], floors: [2, 2, 2, 1], order: [30, 10, 20, 5], arrival: [7, 2, 4, 1], destinations: [4, 0, 3, 2] };
  assert.equal(render('${indexWhere(states, 1, floors, 2, 0, order)}', values), '1');
  assert.equal(render('${destinations[indexWhere(states, 1, floors, 2, 0, order)]}', values), '0');
  assert.equal(render('${indexWhere(states, 1, floors, 2, 1, order)}', values), '0');
  assert.equal(render('${minWhere(arrival, states, 1, floors, 2)}', values), '2');
  assert.equal(render('${indexWhere(states, 7)}', values), '-1');
  assert.throws(() => render('${destinations[indexWhere(states, 7)]}', values), /index/);
  assert.throws(() => render('${minWhere(arrival, states, 7)}', values), /no matching/);
  assert.throws(() => render('${indexWhere(states, 1, floors, 2, 0, bad)}', { ...values, bad: [1] }), /same bounded length/);
  assert.throws(() => render('${minWhere(arrival, states, true)}', values), /type/);
});
test('phys observations: hidden dynamic selection defers math, while static bad indexes fail', () => {
  const array = (name, values) => ({ id: name, source_name: name, condition_field: { kind: 'composite', array_len: values.length, children: values.map(() => ({ kind: 'integer', type: 'u8' })) }, observation: { value: 'array', members: values.map((value, index) => ({ name: '[' + index + ']', value: String(value) })) } });
  const signals = { variables: [array('states', [0, 0]), array('values', [7, 9])] };
  const source = plan('${values[indexWhere(states, 1)]}');
  const bound = new PhysObservations(source, signals);
  assert.throws(() => render(source.nodes[0].shape.text, observationSymbols(bound.snapshot())), /index/);
  assert.throws(() => new PhysObservations(plan('${values[2]}'), signals), /static array index/);
});

test('phys presentation: lamp states are typed data and preserve safe colours', () => {
  const fill = { source: { port: 'limit' }, values: { false: '#E6E8E6', true: '#DCEADF' } };
  assert.equal(drawingColor(fill, { read: () => false }), '#E6E8E6');
  assert.equal(drawingColor(fill, { read: () => true }), '#DCEADF');
  assert.throws(() => drawingColor(fill, { read: () => 2 }), /No colour/);
  const p = plan('Static');
  p.nodes[0].shape = { kind: 'circle', radius: 12, text: '2', fill };
  p.nodes[0].description = 'Floor 2: ${limit}';
  assert.equal(readPhys(JSON.stringify(p)).nodes[0].shape.text, '2');
  for (const bad of ['url(x)', 'red', '#000000;stroke:url(x)']) {
    const copy = structuredClone(p); copy.nodes[0].shape.fill.values.true = bad;
    assert.throws(() => readPhys(JSON.stringify(copy)), /colour/);
  }
});

const packedField = (size, kind = 'bool') => ({ kind: 'composite', array_len: size, children: Array.from({ length: size }, (_, index) => ({ name: String(index), kind, type: kind })) });
test('phys observations: packed bool and bit arrays use their exact declared width', () => {
  const field = packedField(2);
  for (let mask = 0; mask < 4; mask++) assert.deepEqual(observationValue(field, { value: String(mask) }), [Boolean(mask & 1), Boolean(mask & 2)]);
  assert.deepEqual(observationValue(packedField(2, 'bit'), { value: '3' }), [1, 1]);
  const wide = observationValue(packedField(65), { value: '[9007199254740993, 1]', members: [{ name: '[0]', value: '9007199254740993' }, { name: '[1]', value: '1' }] });
  assert.equal(wide[0], true); assert.equal(wide[1], false); assert.equal(wide[53], true); assert.equal(wide[64], true);
  const full = observationValue(packedField(64), { value: '18446744073709551615' });
  assert.equal(full.length, 64); assert.ok(full.every(Boolean));
  const maximum = observationValue(packedField(4096), { value: 'words', members: Array.from({ length: 64 }, (_, index) => ({ name: '[' + index + ']', value: '0' })) });
  assert.equal(maximum.length, 4096); assert.ok(maximum.every(value => value === false));
  assert.throws(() => observationValue(packedField(4097), { value: '0' }), /shape differs/);
  const signal = { id: 'bits', source_name: 'bits', condition_field: field, observation: { value: '2' } };
  const observations = new PhysObservations(plan('${bits[1]} / ${indexWhere(bits, true) + 1}'), { inputs: [signal] });
  assert.equal(render('${bits[1]} / ${indexWhere(bits, true) + 1}', observationSymbols(observations.snapshot())), 'true / 2');
  assert.throws(() => new PhysObservations(plan('${bits[2]}'), { inputs: [signal] }), /static array index/);
});
test('phys observations: packed normalization refuses overflow and malformed representations', () => {
  for (const value of ['-1', '-0', '4', '255', '00', '+1', '1.5', '1e0', 'true', 'NaN', '9'.repeat(300)]) assert.throws(() => observationValue(packedField(2), { value }));
  for (const observation of [{ value: '0', members: null }, { value: '0', members: [{ name: '[0]', value: '0' }] }, { value: '[0, 2]', members: [{ name: '[0]', value: '0' }, { name: '[1]', value: '2' }] }]) assert.throws(() => observationValue(packedField(65), observation));
  assert.throws(() => observationValue(packedField(65), { value: '[0, 1]', members: [{ name: '[0]', value: '0' }, { name: '[0]', value: '1' }] }));
  assert.throws(() => observationValue({ ...packedField(2), children: [{ kind: 'bool', type: 'bool' }, { kind: 'integer', type: 'u8' }] }, { value: '0' }));
  assert.throws(() => observationValue({ ...packedField(2), children: [{ kind: 'bool', type: 'u8' }, { kind: 'bool', type: 'u8' }] }, { value: '0' }));
});
test('phys observations: numeric arrays and structs still require their real members', () => {
  const field = { kind: 'composite', array_len: 2, children: [{ kind: 'integer', type: 'u8' }, { kind: 'integer', type: 'u8' }] };
  assert.throws(() => observationValue(field, { value: '3' }), /shape differs/);
  assert.deepEqual(observationValue(field, { value: '[7, 9]', members: [{ name: '[0]', value: '7' }, { name: '[1]', value: '9' }] }), [7, 9]);
  assert.throws(() => observationValue({ kind: 'composite', type: 'Point', children: [{ name: 'x', kind: 'integer', type: 'u8' }] }, { value: '3' }));
  assert.deepEqual(observationValue(packedField(2), { value: '[false, true]', members: [{ name: '[0]', value: 'false' }, { name: '[1]', value: 'true' }] }), [false, true]);
});
