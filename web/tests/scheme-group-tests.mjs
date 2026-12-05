import assert from "node:assert/strict";
import test from "node:test";
import { Scheme } from "../static/scheme.js";
import { sheetRun } from "../static/scheme-run.js";

test("parallel conditions share a route but retain identity, aliases and highlighting", () => {
  const scheme = Object.create(Scheme.prototype);
  scheme.layout = { sheets: { "/": { edges: { "A>B:1": { name: "second" } } } } };
  scheme.t = key => key;
  const nodes = ["A", "B", "C"].map((name, order) => ({ name, rank: order, order, kind: "state" }));
  const edges = [
    ["A", "B", "first"], ["A", "B", "second"], ["A", "B", "third"],
    ["B", "A", "back"], ["A", "C", "other"], ["B", "B", "loop1"], ["B", "B", "loop2"],
  ].map(([from, to, condition], i) => ({ from, to, condition, ordinal: i === 1 || i === 2 ? i : i === 6 ? 1 : 0, kind: "ref" }));
  const found = { path: "/", nodes, edges };
  const before = JSON.stringify(found);
  const sheet = scheme.modelSheet(found);
  assert.equal(sheet.edges.length, 4);
  assert.equal(sheet.edges[0].mark, "K1, K2, K3");
  assert.equal(sheet.edges[0].cond, "first\nsecond\nthird");
  assert.equal(sheet.edges[0].members[1].alias, "second");
  assert.equal(sheet.edges[1].mark, "K4");
  assert.equal(sheet.edges[3].mark, "K6, K7");
  assert.equal(JSON.stringify(found), before);
  const lit = sheetRun(sheet, { checks: [{ path: [], from: "A", to: "B", guard: "second", result: true }] }, { root: true });
  assert.ok(lit.checkedEdges.has("A>B:0"));
  assert.equal(lit.checkedEdges.size, 1);
});
