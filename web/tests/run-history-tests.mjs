import assert from "node:assert/strict";
import test from "node:test";
import { RunHistory } from "../static/run-history.js";
import { sheetRun } from "../static/scheme-run.js";

const frame = tick => ({ tick, active: [{path: [], model: "Main", state: `S${tick}`}], signals: { inputs: [{id:"@1:x", value:String(tick)}]}, transitions: [] });

test("история: первый/последний снимки независимы от живых данных", () => {
  const history = new RunHistory();
  const first = frame(1);
  history.append(first);
  first.signals.inputs[0].value = "changed";
  history.append(frame(2));
  history.select(1);
  assert.equal(history.current.signals.inputs[0].value, "1");
  assert.throws(() => { history.current.signals.inputs[0].value = "99"; }, TypeError);
  history.append(frame(3));
  assert.equal(history.current.tick, 1);
  history.select(3);
  assert.equal(history.historical, true);
  history.live();
  assert.equal(history.historical, false);
  assert.equal(history.current.tick, 3);
});

test("история: граница кадров, байтов и инвалидирование старых ответов", () => {
  const history = new RunHistory({frames: 2, bytes: 10000});
  history.clear(7);
  history.append(frame(1), 7);
  history.select(1);
  history.append(frame(2), 7);
  history.append(frame(3), 7);
  assert.deepEqual(history.list().map(f=>f.tick), [2,3]);
  assert.equal(history.historical, false);
  assert.equal(history.dropped, 1);
  assert.equal(history.select(1), false);
  history.clear(8);
  assert.equal(history.append(frame(4), 7), false);
  assert.equal(history.current, null);
  assert.equal(history.bytes, 0);
  const tiny = new RunHistory({bytes: 1});
  tiny.append(frame(1));
  assert.equal(tiny.list().length, 0);
  assert.equal(tiny.bytes, 0);
  assert.equal(tiny.latest.tick, 1);
});

test("история: состояния и прошедшие переходы только выбранного экземпляра", () => {
  const a = [{owner:"Main", step:1, model:"Meter"}];
  const b = [{owner:"Main", step:2, model:"Meter"}];
  const sheet = {path:"/Meter", nodes:[{name:"Idle"},{name:"Run"}], edges:[{from:"Idle",to:"Run",key:"go"}]};
  const run = {active:[{path:a,model:"Meter",state:"Run"},{path:b,model:"Meter",state:"Idle"}], transitions:[{path:a,model:"Meter",from:"Idle",to:"Run"}]};
  const first = sheetRun(sheet,run,{root:false,model:"Meter",instancePath:a});
  assert.deepEqual([...first.running],["Run"]);
  assert.deepEqual([...first.firedEdges],["go"]);
  const second = sheetRun(sheet,run,{root:false,model:"Meter",instancePath:b});
  assert.deepEqual([...second.running],["Idle"]);
  assert.deepEqual([...second.firedEdges],[]);
});


test("история: штатные 500 кадров вытесняют только старейший", () => {
  const history = new RunHistory();
  for (let tick = 1; tick <= 500; tick++) history.append(frame(tick));
  assert.equal(history.list().length, 500);
  history.select(1);
  history.append(frame(501));
  assert.equal(history.list().length, 500);
  assert.equal(history.list()[0].tick, 2);
  assert.equal(history.historical, false);
  assert.equal(history.dropped, 1);
});
