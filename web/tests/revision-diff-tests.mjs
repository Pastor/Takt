import assert from "node:assert/strict";
import test from "node:test";
import { diffLines, RevisionComparison } from "../static/revision-diff.js";

test("diff reconstructs both exact texts, including CRLF and missing LF", () => {
  for (const [a,b] of [["", "new\n"], ["a\nb\nc\n", "a\nc\nd\n"], ["a\r\n", "a\n"], ["a", "a\n"], ["same", "same"], ["x\n".repeat(600), "y\n".repeat(600)]]) {
    const diff = diffLines(a,b);
    assert.equal(diff.filter(l => l.kind !== "server").map(l => l.text).join(""),a);
    assert.equal(diff.filter(l => l.kind !== "local").map(l => l.text).join(""),b);
  }
  assert.deepEqual(diffLines("a\nb\nc\n", "a\nc\nd\n").map(l=>l.kind), ["same","local","same","server"]);
});

test("closing comparison ignores delayed replies and preserves export snapshot", async () => {
  let resolve;
  const c = new RevisionComparison({replaceChildren(){}}, {read:()=>new Promise(r=>{resolve=r;}), t:()=>"", download:(...args)=>{exported=args;}});
  c.render = ()=>{};
  let exported;
  const pending = c.open({project:"p",file:"m.takt",local:"<script>text</script>",seen:1});
  c.exportLocal(); assert.equal(exported[1],"<script>text</script>");
  c.clear(); resolve({text:"secret",revision:2}); await pending;
  assert.equal(c.current,null);
});
