import assert from "node:assert/strict";
import test from "node:test";
import { Diagnostics } from "../static/diagnostics.js";

const context = { model: '[22,"main.takt"]', kind: 'takt', source: 'broken', files: {}, target: 'c', args: '' };
const error = { code: 'SE-001', message: 'unknown', severity: 'error', range: { start_line: 1, start_character: 2 } };
const check = (state, kind, items) => state.complete(state.begin(kind), items, '2026-11-30T17:00:00Z');

test('error → correction → success replaces current and preserves revision/time/code in history', () => {
  const state = new Diagnostics(); state.activate(context);
  check(state, 'analysis', [error]); check(state, 'target', [error]);
  assert.deepEqual(state.current(), [error], 'analysis and target duplicates are merged');
  state.activate({ ...context, source: 'valid' });
  assert.deepEqual(state.current(), [], 'previous revision must disappear before next result');
  check(state, 'analysis', []); check(state, 'target', []);
  assert.deepEqual(state.current(), []);
  assert.equal(state.last().context.revision, 2);
  assert.equal(state.history[0].items[0].code, 'SE-001');
  assert.equal(state.history[0].time, '2026-11-30T17:00:00Z');
  assert.equal(state.stale(state.history[0]), true);
});

test('reverse responses in same context: older success cannot erase a newer error', () => {
  const state = new Diagnostics(); state.activate(context);
  const older = state.begin('target'), newer = state.begin('target');
  state.complete(newer, [error]);
  assert.equal(state.complete(older, []), false);
  assert.deepEqual(state.current(), [error]);
  assert.equal(state.last().id, newer.id);
  assert.equal(state.history.length, 2);
  assert.equal(state.stale(state.history[1]), true);
  assert.equal(state.complete(newer, []), false, 'duplicate response is ignored');
});

test('reverse responses after context change: late error remains only in history', () => {
  const state = new Diagnostics(); state.activate(context);
  const older = state.begin('target');
  state.activate({ ...context, source: 'valid' }); check(state, 'target', []);
  assert.equal(state.complete(older, [error]), false);
  assert.deepEqual(state.current(), []);
  assert.equal(state.last().context.revision, 2);
  assert.equal(state.history.at(-1).context.revision, 1);
});

test('file, project, target, arguments, imported content and kind invalidate the result', () => {
  for (const patch of [{model:'[22,"other.takt"]'}, {model:'[23,"main.takt"]'}, {target:'st'}, {args:'--x'}, {files:{'lib.takt':'new'}}, {kind:'markdown'}]) {
    const state = new Diagnostics(); state.activate(context); check(state, 'target', [error]);
    const record = state.last(); state.activate({ ...context, ...patch });
    assert.deepEqual(state.current(), []);
    assert.equal(state.stale(record), true);
    assert.equal(state.history.length, 1);
  }
});

test('clear does not remove history or allow pending replies to restore current', () => {
  const state = new Diagnostics(); state.activate(context); check(state, 'analysis', [error]);
  const pending = state.begin('target'); state.clear();
  assert.deepEqual(state.current(), []); assert.equal(state.history.length, 1);
  assert.equal(state.complete(pending, [error]), false);
  assert.deepEqual(state.current(), []); assert.equal(state.history.length, 2);
  check(state, 'target', []); assert.equal(state.cleared, false);
});

test('history rotates as complete check records; current survives rotation', () => {
  const state = new Diagnostics(); state.activate(context); state.keep = 2;
  check(state, 'analysis', [error]); check(state, 'target', []); check(state, 'target', []);
  assert.equal(state.history.length, 2); assert.deepEqual(state.current(), [error]);
  const old = state.context;
  state.activate({ ...context, files: { z:'z', a:'a' } });
  const stable = state.context; state.activate({ ...context, files: { a:'a', z:'z' } });
  assert.equal(state.context, stable); assert.notEqual(old, stable);
});
