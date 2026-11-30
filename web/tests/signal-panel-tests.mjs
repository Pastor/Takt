// Сигналы наблюдения не объединяются по имени и сравнивают соседние такты.
import assert from "node:assert/strict";
import test from "node:test";
import { signalHeight, UI_KEYS } from "../static/shell.js";
import { signalRows } from "../static/signal-panel.js";

test("signal delta distinguishes instances and large exact values", () => {
  const old = [{ id: "1:x", name: "Counter::x", value: "9007199254740992" }, { id: "2:x", name: "Counter::x", value: "0" }];
  const current = [{ ...old[0], value: "9007199254740993" }, old[1]];
  assert.deepEqual(signalRows(current, old).map((x) => x.changed), [true, false]);
  assert.deepEqual(signalRows(current).map((x) => x.changed), [false, false]);
});

test("changed-first preserves both groups and original ordering on toggle off", () => {
  const previous = ["a", "b", "c", "d"].map((id) => ({ id, name: id, value: "0" }));
  const current = previous.map((x) => ({ ...x, value: ["b", "d"].includes(x.id) ? "1" : "0" }));
  assert.deepEqual(signalRows(current, previous, true).map((x) => x.id), ["b", "d", "a", "c"]);
  assert.deepEqual(signalRows(current, previous, false).map((x) => x.id), ["a", "b", "c", "d"]);
  assert.deepEqual(current.map((x) => x.id), ["a", "b", "c", "d"]);
});

test("new/reset values have no stale changes, absent signals disappear", () => {
  assert.deepEqual(signalRows([{ id: "new", name: "x", value: "1" }], [{ id: "old", value: "0" }]).map((x) => x.changed), [false]);
  assert.deepEqual(signalRows([], [{ id: "old", value: "1" }]), []);
});

test("signal height validates saved choices and unavailable storage", () => {
  const storage = value => ({ getItem: key => key === UI_KEYS.signalHeight ? value : null });
  for (const height of [8, 16, 24, 32]) assert.equal(signalHeight(storage(String(height))), height);
  for (const invalid of [null, "", "0", "12", "NaN", "Infinity", "16px"]) assert.equal(signalHeight(storage(invalid)), 16);
  assert.equal(signalHeight({ getItem() { throw Error("blocked"); } }), 16);
});

// Редактор блоков принимает только значение объявленного типа и точные числа.
test("signal input rejects invalid bit, bool, signed and fixed values without rounding", async () => {
  const { fieldValue } = await import("../static/sim-panel.js");
  assert.deepEqual(fieldValue({ name: "@1:on", kind: "bit" }, "1"), { value: 1 });
  assert.ok("key" in fieldValue({ name: "@1:on", kind: "bit" }, "2"));
  assert.ok("key" in fieldValue({ name: "@1:on", kind: "bool" }, "yes"));
  assert.deepEqual(fieldValue({ name: "@1:on", kind: "bool" }, "false"), { value: false });
  const signed = { name: "@1:level", kind: "integer", min: "-128", max: "127" };
  assert.deepEqual(fieldValue(signed, "-128"), { value: -128 });
  assert.ok("key" in fieldValue(signed, "-129"));
  assert.ok("key" in fieldValue(signed, "128"));
  const wide = { ...signed, min: "0", max: "18446744073709551615" };
  assert.deepEqual(fieldValue(wide, "9007199254740993"), { value: "9007199254740993" });
  assert.deepEqual(fieldValue(wide, "18446744073709551615"), { value: "18446744073709551615" });
  assert.equal(fieldValue({ ...wide, name: "wide" }, "9007199254740993").key, "simPanel.tooWide");
  assert.equal(fieldValue(wide, "18446744073709551616").key, "simPanel.outOfRange");
  assert.ok("key" in fieldValue({ name: "@1:g", kind: "fixed", m: 8, n: 8 }, "128"));
  assert.deepEqual(fieldValue({ name: "@1:g", kind: "fixed", m: 8, n: 8 }, "127.99609375"), { value: { fixed_repr: "32767" } });
  assert.ok("key" in fieldValue({ name: "@1:hold", kind: "duration" }, "9223372036855"));
});


test("exact fields keep sub-millisecond and fixed-point representations", async () => {
  const { fieldValue } = await import("../static/sim-panel.js");
  assert.deepEqual(fieldValue({name:"@1:t",kind:"duration"}, "0.000001"), {value:{duration_ns:"1"}});
  assert.ok("key" in fieldValue({name:"@1:t",kind:"duration"}, "0.0000001"));
  const q = {name:"@1:q",kind:"fixed",m:1,n:63};
  assert.deepEqual(fieldValue(q,"0.999999999999999999891579782751449556599254719913005828857421875"), {value:{fixed_repr:"9223372036854775807"}});
  assert.ok("key" in fieldValue(q,"1"));
});
