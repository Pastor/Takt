import assert from "node:assert/strict";
import test from "node:test";
import { namedSignals, explorerSettings } from "../static/signal-explorer.js";
import { UI_KEYS } from "../static/shell.js";
import { RunHistory } from "../static/run-history.js";

test("named rows distinguish instances, directions and exact nested members", () => {
  const signal = { id: "1:x", name: "Meter[1]::x", value: "rounded", observation: { value: "Sample{wide=18446744073709551615}", members: [{ name: "wide", value: "18446744073709551615" }] } };
  const signals = { inputs: [signal, { ...signal, id: "2:x", name: "Meter[2]::x" }], outputs: [signal] };
  const rows = namedSignals(signals);
  assert.equal(new Set(rows.map(row => row.key)).size, 6);
  assert.equal(rows[1].name, "Meter[1]::x.wide");
  assert.equal(rows[1].value, "18446744073709551615");
  assert.equal(rows[1].parent, rows[0].key);
  const history = new RunHistory({ frames: 2 });
  history.append({ tick: 1, signals });
  history.append({ tick: 2, signals: { inputs: [{ ...signal, observation: {value: "2"} }] } });
  const saved = JSON.stringify(history.list());
  history.select(1);
  assert.equal(namedSignals(history.current.signals)[1].value, "18446744073709551615");
  namedSignals(history.current.signals).reverse();
  assert.equal(JSON.stringify(history.list()), saved, "наблюдение не мутирует кадры");
  history.append({ tick: 3, signals });
  assert.equal(history.historical, false);
  assert.deepEqual(history.list().map(frame => frame.tick), [2, 3]);
});

test("view and chosen signals use browser settings with safe defaults", () => {
  const storage = { getItem(key) { return key === UI_KEYS.signalView ? "waves" : '["a","b",42]'; } };
  assert.equal(explorerSettings(storage).view, "waves");
  assert.deepEqual([...explorerSettings(storage).selected], ["a", "b"]);
  assert.equal(explorerSettings({getItem: () => "bad"}).view, "compact");
  assert.equal(explorerSettings({getItem() { throw Error("blocked"); }}).selected.size, 0);
});
