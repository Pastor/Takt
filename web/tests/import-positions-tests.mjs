// Позиции импортов проверяются на реальном ABI, включая модуль экспорта.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Bridge } from "../static/bridge.js";

const core = process.argv[2];
const drawing = process.env.TAKT_EXPORT_WASM ?? core?.replace(/takt_wasm\.wasm$/, "takt_wasm_export.wasm");
const ports = "\n// Русский комментарий\nmodel Device {\n  in accepted:i32;\n\n      in rejected:u64;\n  start Idle;\n}\n";
const broken = "\n// Русский комментарий\nmodel Device {\n  start Idle {\n\n    always { missing := 1; }\n  }\n}\n";
const root = 'import {Device} from "ports.takt";\nstart Main=Device;';

async function bridge(path) {
  const { instance } = await WebAssembly.instantiate(await readFile(path), {});
  return new Bridge(instance.exports);
}

function position(value, code, file, line, column) {
  assert.equal(value.ok, false, JSON.stringify(value));
  assert.deepEqual(
    [value.error.code, value.error.file, value.error.line, value.error.column],
    [code, file, line, column],
    JSON.stringify(value),
  );
}

test("WASM: imported CC027 uses child coordinates for every import form", { skip: !core }, async () => {
  const b = await bridge(core);
  for (const directive of [
    'import "ports.takt";',
    'import {Device} from "ports.takt";',
    'import "ports.takt" as Library;',
    'import * as Library from "ports.takt";',
    'import {Device} from "./ports.takt";',
  ]) {
    position(b.compile("c", "--simintech", `${directive}\nstart Main=Device;`, "app.takt", {
      "ports.takt": ports,
    }), "CC-027", "ports.takt", 6, 7);
  }
  position(b.compile("c", "--simintech", `${ports}start Main=Device;`, "app.takt"),
    "CC-027", "app.takt", 6, 7);
});

test("WASM: transitive aliases and duplicate basenames retain the owning file", { skip: !core }, async () => {
  const b = await bridge(core);
  position(b.compile("c", "--simintech",
    'import {Device as Machine} from "middle.takt"; start Main=Machine;', "app.takt", {
      "middle.takt": 'import {Device} from "ports.takt";', "ports.takt": ports,
    }), "CC-027", "ports.takt", 6, 7);
  position(b.compile("c", "--simintech",
    'import {First} from "a/ports.takt"; import {Device} from "b/ports.takt"; start Main=First | Device;', "app.takt", {
      "a/ports.takt": "model First { in accepted:i32; start Idle; }", "b/ports.takt": ports,
    }), "CC-027", "b/ports.takt", 6, 7);
});

test("WASM: imported semantic error agrees across compile, simulation and verify", { skip: !core }, async () => {
  const b = await bridge(core);
  const files = { "ports.takt": broken };
  const values = [
    b.compile("c", "", root, "app.takt", files),
    b.simOpen(root, "", 0, files),
    b.verify({ source: root, filename: "app.takt", files, revision: "position" }),
  ];
  for (const value of values) position(value, "SE-003", "ports.takt", 6, 14);
  const missing = b.compile("c", "", '\nimport "absent.takt"; start Idle;', "app.takt");
  assert.equal(missing.error.code, "SE-013");
  assert.equal(missing.error.line, 2, JSON.stringify(missing));
});

test("WASM: generated warning names its imported source", { skip: !core }, async () => {
  const b = await bridge(core);
  const source = '// Русский комментарий\nmodel Device {\n  start Idle {\n    always { debug("такт"); }\n  }\n}\n';
  const value = b.compile("c", "", root, "app.takt", { "ports.takt": source });
  assert.equal(value.ok, true, JSON.stringify(value));
  const warning = value.warnings.find(w => w.code === "CC-024");
  assert.deepEqual([warning?.file, warning?.line, warning?.column], ["ports.takt", 4, 14]);
});

test("WASM export: run refusal uses the memory project's source coordinates", { skip: !core }, async () => {
  const b = await bridge(drawing);
  const value = b.exportProject({
    files: {
      "app.takt": root, "ports.takt": broken,
      "app.takt-ui": JSON.stringify({ format: 1, sheets: { "/": { nodes: { Main: { x: 72, y: 72 } } } } }),
    },
    main_file: "app.takt", model: "app.takt", view: "run", formats: ["svg"], steps: 1,
  });
  assert.equal(value.ok, false, JSON.stringify(value));
  assert.match(value.error.message, /ports\.takt:6:14: \[SE-003\]/);
});


test("WASM: root, import and external-map coordinates have distinct owners", { skip: !core }, async () => {
  const b = await bridge(core);
  const source = "import {Device} from \"ports.takt\";\nstart Main=Device;";
  const child = "\n\nmodel Device {\n  out seen:u8 at 0x100;\n  start Idle { always { seen:=1; } }\n}";
  const map = "\n\n\n\nseen=0x200;\nMISSING=0x300;";
  for (const target of ["c-hal", "st-at", "sv-mmio"]) {
    const value = b.compile(target, "--address-map board.takt-map", source, "app.takt", {
      "ports.takt": child, "board.takt-map": map,
    });
    assert.equal(value.ok, true, JSON.stringify(value));
    for (const [code, line] of [["SE-050", 5], ["SE-051", 6]]) {
      const warning = value.warnings.find(w => w.code === code);
      assert.deepEqual([warning?.file, warning?.line, warning?.column], ["board.takt-map", line, 1]);
    }
  }
  const active = "\n// Active root\nmodel Logger {\n  start Log {\n    always { debug(\"root\"); }\n  }\n}\nimport {Device} from \"ports.takt\";\nstart Main=Logger | Device;";
  const imported = "\n// Child\nmodel Device {\n  out seen:u8 at 0x100;\n  start Idle {\n    always { debug(\"child\"); seen:=1; }\n  }\n}";
  const value = b.compile("c-hal", "--address-map board.takt-map", active, "app.takt", {
    "app.takt": "start Stale;", "ports.takt": imported, "board.takt-map": map,
  });
  assert.equal(value.ok, true, JSON.stringify(value));
  for (const [code, file, line, column] of [
    ["CC-024", "app.takt", 5, 14], ["CC-024", "ports.takt", 6, 14],
    ["SE-050", "board.takt-map", 5, 1], ["SE-051", "board.takt-map", 6, 1],
  ]) {
    const warning = value.warnings.find(w => w.code === code && w.file === file);
    assert.deepEqual([warning?.line, warning?.column], [line, column]);
  }
});
