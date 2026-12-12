// Общий UI: настоящий граф WASM, импортированные объявления и экземпляры.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Bridge } from "../static/bridge.js";
import { Scheme } from "../static/scheme.js";
import * as layout from "../static/layout.js";

let loaded;
async function bridges() {
  if (loaded) return loaded;
  const core = process.argv[2] ?? process.env.TAKT_WASM;
  assert.ok(core, "проверка требует настоящий WASM");
  const drawing = process.env.TAKT_EXPORT_WASM ?? core.replace(/takt_wasm\.wasm$/, "takt_wasm_export.wasm");
  async function load(path) {
    const { instance } = await WebAssembly.instantiate(await readFile(path), {});
    return new Bridge(instance.exports);
  }
  loaded = { core: await load(core), drawing: await load(drawing) };
  return loaded;
}

export const SOURCE = 'import { Machine as Left, Machine as Right, Motor } from "lib.takt"; start Run = Left | Right;';
export const FILES = { "main.takt": SOURCE, "lib.takt": "model Motor { start Idle { ref Moving; } state Moving; } model Machine { start Work = Motor; }" };

test("общий UI: реальные импорты, alias и вложенные экземпляры имеют независимые листы", async () => {
  const { core } = await bridges();
  const graph = core.graph(SOURCE, "main.takt", FILES, true);
  assert.equal(graph.ok, true, JSON.stringify(graph));
  assert.equal(graph.sheets.length, 5);
  const left = graph.sheets.find(sheet => sheet.path === "@lib.takt/Motor~Run:1:Right/Work:1:Motor");
  const right = graph.sheets.find(sheet => sheet.path === "@lib.takt/Motor~Run:2:Right/Work:1:Motor");
  assert.equal(left.source_file, "lib.takt");
  assert.deepEqual(left.nodes.map(n => n.name), ["Idle", "Moving"]);
  assert.equal(left.edges[0].to, "Moving");
  const stored = layout.placeAll(graph);
  stored.project = "main.takt";
  layout.place(stored, left.path, "Idle", 120, 180);
  layout.place(stored, right.path, "Idle", 420, 300);
  const restored = layout.parse(layout.canonical(stored));
  assert.equal(restored.problem, null);
  assert.equal(restored.layout.project, "main.takt");
  assert.notDeepEqual(restored.layout.sheets[left.path], restored.layout.sheets[right.path]);
  assert.equal(layout.reconcile(restored.layout, graph).extras, 0);
  assert.equal(layout.canonical(layout.prune(restored.layout, graph)), layout.canonical(restored.layout));
  const scheme = Object.create(Scheme.prototype);
  Object.assign(scheme, { graph, layout: restored.layout, t: key => key });
  const run = scheme.modelSheet(graph.sheets[0]);
  const enter = scheme.target(run, run.nodes[0]);
  assert.equal(enter.kind, "composition");
  const composition = scheme.sheetOf(enter);
  const first = scheme.target(composition, composition.nodes[0]);
  const second = scheme.target(composition, composition.nodes[1]);
  assert.notEqual(first.path, second.path);
  assert.notDeepEqual(first.instancePath, second.instancePath);
  const leftMachine = scheme.sheetOf(first);
  const motor = scheme.sheetOf(scheme.target(leftMachine, leftMachine.nodes[0]));
  assert.equal(motor.nodes.find(n => n.name === "Idle").x, 120);
});

test("общий UI: fallback объявления сохраняется, первая правка изолирует экземпляр", () => {
  const stored = layout.empty(); stored.project = "main.takt";
  layout.place(stored, "@lib.takt/Motor", "Idle", 100, 120);
  layout.place(stored, "@lib.takt/Motor", "Moving", 100, 300);
  const left = "@lib.takt/Motor~Run:1:Right/Work:1:Motor";
  const right = "@lib.takt/Motor~Run:2:Right/Work:1:Motor";
  layout.place(stored, left, "Idle", 300, 150);
  assert.equal(layout.recordOf(stored, left).nodes.Moving.y, 300);
  assert.equal(layout.recordOf(stored, right).nodes.Idle.x, 100);
  assert.equal(layout.parse(layout.canonical(stored)).layout.project, "main.takt");
});

test("общий UI: геометрия и экспорт берут единственный корневой файл", async () => {
  const { core, drawing } = await bridges();
  const graph = core.graph(SOURCE, "main.takt", FILES, true);
  const stored = layout.placeAll(graph); stored.project = "main.takt";
  const text = layout.canonical(stored);
  const geometry = drawing.schemeGeometry(SOURCE, text, null, "main.takt", FILES);
  assert.equal(geometry.ok, true, JSON.stringify(geometry));
  assert.equal(geometry.sheets.length, 6, "корень, его композиция и четыре экземпляра");
  const reply = drawing.exportProject({ files: { ...FILES, "main.takt-ui": text }, main_file: "main.takt", formats: ["svg"] });
  assert.equal(reply.ok, true, JSON.stringify(reply));
  assert.equal(reply.files.length, 6);
  assert.ok(reply.files.every(file => file.name.endsWith(".svg")));
});

test("общий UI: отсутствующий импорт явно отвергается настоящим WASM", async () => {
  const { core } = await bridges();
  const reply = core.graph('import "missing.takt"; start Run;', "main.takt", {}, true);
  assert.equal(reply.ok, false);
  assert.equal(reply.error.code, "SE-013");
});

test("общий UI: runtime адреса alias берутся у owning resolver и точно совпадают с симулятором", async () => {
  const { core, drawing } = await bridges();
  const source = SOURCE.replace(", Motor }", ", Motor as Rotor }");
  const files = { ...FILES, "main.takt": source };
  const graph = core.graph(source, "main.takt", files, true);
  assert.equal(graph.ok, true, JSON.stringify(graph));
  const session = core.simOpen(source, "", 0, files, 2);
  assert.equal(session.ok, true, JSON.stringify(session));
  try {
    const tick = core.simTick(session.id, 1).frames[0];
    const leaves = graph.sheets.filter(sheet => sheet.nodes.some(node => node.name === "Moving"));
    assert.equal(leaves.length, 2);
    const stored = layout.placeAll(graph); stored.project = "main.takt";
    const scheme = Object.create(Scheme.prototype);
    Object.assign(scheme, { graph, layout: stored, t: key => key });
    const { placeOf, sheetRun } = await import("../static/scheme-run.js");
    for (const leaf of leaves) {
      assert.equal(session.instances.filter(instance => JSON.stringify(instance.path) === JSON.stringify(leaf.runtime_path)).length, 1);
      const sheet = scheme.sheetOf({ kind: "model", path: leaf.path });
      const lit = sheetRun(sheet, tick, placeOf(sheet, graph));
      assert.deepEqual([...lit.running], ["Moving"]);
      assert.equal(lit.counts.get("Moving"), 1, "соседний экземпляр не удваивает подсветку");
    }
    const geometry = drawing.schemeGeometry(source, layout.canonical(stored), tick, "main.takt", files);
    assert.equal(geometry.ok, true, JSON.stringify(geometry));
    for (const leaf of leaves) {
      const found = geometry.sheets.find(sheet => sheet.key === leaf.path);
      assert.deepEqual(found.lit.running, ["Moving"]);
      assert.equal(found.lit.counts.Moving, 1);
    }
  } finally { core.simClose(session.id); }
});

test("общий UI: старый локальный черновик не подменяет общий файл при открытии устройства", () => {
  const saved = layout.canonical({ ...layout.empty(), project: "main.takt", sheets: { "/": { nodes: { Run: { x: 10, y: 20 } } } } });
  const child = layout.canonical({ ...layout.empty(), sheets: { "/": { nodes: { Idle: { x: 30, y: 40 } } } } });
  assert.deepEqual(layout.preferDraft(child, saved), { text: saved, fromDraft: false });
});

test("общий UI: незавершённая семантика показывает AST и сохраняет координаты разрешённых экземпляров", async () => {
  const { core } = await bridges();
  const valid = core.graph(SOURCE, "main.takt", FILES, true);
  const stored = layout.placeAll(valid); stored.project = "main.takt";
  const invalid = core.graph(`${SOURCE}\nvar bad: u8 := missing;`, "main.takt", FILES, true);
  assert.equal(invalid.ok, true, JSON.stringify(invalid));
  assert.equal(invalid.project_preview, true);
  assert.ok(invalid.execution.unavailable);
  assert.equal(layout.canonical(layout.prune(stored, invalid)), layout.canonical(stored));
  const scheme = Object.create(Scheme.prototype);
  Object.assign(scheme, { graph: invalid, layout: stored, t: key => key });
  assert.equal(scheme.sheetOf({ kind: "model", path: "/" }).editable, false);
});

test("общий UI: экспорт из редактора устройства сохраняет корень, имя правки и сценарий", async () => {
  const { schemeExport } = await import("../static/project.js");
  const snapshot = { model: "device.takt", scenario: "device_run.json", main_scenario: "main_run.json", files: { "main.takt": "root", "device.takt": "saved", "main_run.json": "root scenario" } };
  const context = schemeExport(snapshot, { file: "device.takt", kind: "takt", source: "edited device", layout: "shared layout", layoutFile: "main.takt-ui", projectRoot: "main.takt", scenario: "child scenario" });
  assert.equal(context.model, "main.takt");
  assert.equal(context.files["main.takt"], "root");
  assert.equal(context.files["device.takt"], "edited device");
  assert.equal(context.files["main.takt-ui"], "shared layout");
  assert.equal(context.files["device.takt-ui"], undefined);
  assert.equal(context.scenario, "main_run.json");
  assert.equal(context.files["main_run.json"], "root scenario");
});

test("общий UI: настоящий WASM отвергает обход путей, абсолютные и неоднозначные имена", async () => {
  const { core } = await bridges();
  for (const name of ["../lib.takt", "/tmp/lib.takt", "sub/../lib.takt", "C:\\lib.takt"]) {
    const reply = core.graph("start Run;", "main.takt", { [name]: "start Hidden;" }, true);
    assert.equal(reply.ok, false, name);
  }
  const ambiguous = core.graph("start Run;", "main.takt", { "lib.takt": "", "./lib.takt": "" }, true);
  assert.equal(ambiguous.ok, false);
  const missingDisk = core.graph('import "/private/tmp/hidden.takt"; start Run;', "main.takt", {}, true);
  assert.equal(missingDisk.ok, false);
  assert.equal(missingDisk.error.code, "SE-013");
  assert.equal(core.graph("start Run;", "main.takt", {}, true).ok, true, "отказ не загрязняет следующий запрос");
});

test("общий UI: ALL экспорт сохраняет независимые старые модели и непокрытые объявления", async () => {
  const { core, drawing } = await bridges();
  const files = { "main.takt": 'import {Motor} from "lib.takt"; start Primary=Motor;', "lib.takt": "model Motor { start Idle; }", "other.takt": "start Independent;" };
  const shared = layout.placeAll(core.graph(files["main.takt"], "main.takt", files, true)); shared.project = "main.takt";
  const legacy = layout.placeAll(core.graph(files["other.takt"]));
  const request = { files: { ...files, "main.takt-ui": layout.canonical(shared), "other.takt-ui": layout.canonical(legacy) }, main_file: "main.takt", formats: ["svg"] };
  const all = drawing.exportProject(request);
  const main = drawing.exportProject({ ...request, model: "main.takt" });
  const other = drawing.exportProject({ ...request, model: "other.takt" });
  for (const reply of [all, main, other]) assert.equal(reply.ok, true, JSON.stringify(reply.error));
  assert.equal(main.files.length, 2);
  assert.deepEqual(all.files.map(file => file.name), [...main.files, ...other.files].map(file => file.name));
  assert.equal(all.files.length, 3);
  assert.deepEqual(drawing.exportProject(request), all, "порядок и байты повторяются");
  const chosen = drawing.exportProject({ ...request, sheet: "/" });
  assert.equal(chosen.ok, true, JSON.stringify(chosen.error));
  assert.deepEqual(chosen.files.map(file => file.name), ["main.draft.svg"]);
  const incomplete = { ...request, files: { ...request.files } }; delete incomplete.files["other.takt-ui"];
  assert.equal(drawing.exportProject(incomplete).ok, false, "нельзя молча пропустить часть проекта");
});

test("общий UI: единственная модель библиотеки не путается с корнем того же диапазона", async () => {
  const { core, drawing } = await bridges();
  const examples = [
    { source: 'import {Motor as Left, Motor as Right} from "lib.takt"; start Run=Left|Right;', files: { "lib.takt": "model Motor { start Idle { ref Moving; } state Moving; }" }, leaves: 2, definition: "@lib.takt/Motor~" },
    { source: 'import "boot.takt" as Boot; start Run=Boot;', files: { "boot.takt": "start Idle { ref Moving; } state Moving;" }, leaves: 1, definition: "@boot.takt~" },
  ];
  const { placeOf, sheetRun } = await import("../static/scheme-run.js");
  for (const example of examples) {
    const files = { ...example.files, "main.takt": example.source };
    const graph = core.graph(example.source, "main.takt", files, true);
    assert.equal(graph.ok, true, JSON.stringify(graph.error));
    const leaves = graph.sheets.filter(sheet => sheet.path.startsWith(example.definition));
    assert.equal(leaves.length, example.leaves);
    for (const leaf of leaves) assert.deepEqual(leaf.nodes.map(node => node.name), ["Idle", "Moving"]);
    const stored = layout.placeAll(graph); stored.project = "main.takt";
    const scheme = Object.create(Scheme.prototype);
    Object.assign(scheme, { graph, layout: stored, t: key => key });
    const session = core.simOpen(example.source, "", 0, files, 2);
    assert.equal(session.ok, true, JSON.stringify(session.error));
    try {
      const tick = core.simTick(session.id, 1).frames[0];
      const geometry = drawing.schemeGeometry(example.source, layout.canonical(stored), tick, "main.takt", files);
      assert.equal(geometry.ok, true, JSON.stringify(geometry.error));
      for (const leaf of leaves) {
        const sheet = scheme.sheetOf({ kind: "model", path: leaf.path });
        assert.deepEqual([...sheetRun(sheet, tick, placeOf(sheet, graph)).running], ["Moving"]);
        const drawn = geometry.sheets.find(sheet => sheet.key === leaf.path);
        assert.deepEqual(drawn.nodes.map(node => node.name), ["Idle", "Moving"]);
        assert.deepEqual(drawn.lit.running, ["Moving"]);
        assert.equal(drawn.lit.counts.Moving, 1);
      }
    } finally { core.simClose(session.id); }
  }
});


test("общий UI: ошибка разбора двух одноимённых импортов использует точный источник", async () => {
  const { core, drawing } = await bridges();
  const source = '\nimport "left/motor.takt";\nimport "right/motor.takt";\nstart Run;';
  const child = "\n\n// Русский источник\n\nmodel Broken { start Idle {";
  const files = {
    "main.takt": "start Stale;",
    "left/motor.takt": "model Good { start Idle; }",
    "right/motor.takt": child,
  };
  const expected = core.graph(child).error;
  const reply = core.graph(source, "main.takt", files, true);
  assert.equal(reply.ok, false, JSON.stringify(reply));
  assert.deepEqual(
    [reply.error.code, reply.error.file, reply.error.line, reply.error.column],
    [expected.code, "right/motor.takt", expected.line, expected.column],
  );
  const stored = JSON.stringify({ format: 1, project: "main.takt", sheets: {} });
  const geometry = drawing.schemeGeometry(source, stored, null, "main.takt", files);
  assert.equal(geometry.ok, false, JSON.stringify(geometry));
  assert.ok(geometry.error.message.includes(`right/motor.takt:${expected.line}:${expected.column}:`), JSON.stringify(geometry));
  // Архивный контракт остаётся плоским: каталоги отклоняются до построения.
  const directory = drawing.exportProject({ files: { ...files, "main.takt": source, "main.takt-ui": stored }, main_file: "main.takt", formats: ["svg"] });
  assert.equal(directory.ok, false, JSON.stringify(directory));
  const flatSource = '\nimport "motor.takt";\nstart Run;';
  const exported = drawing.exportProject({ files: { "main.takt": flatSource, "motor.takt": child, "main.takt-ui": stored }, main_file: "main.takt", formats: ["svg"] });
  assert.equal(exported.ok, false, JSON.stringify(exported));
  assert.ok(exported.error.message.includes(`motor.takt:${expected.line}:${expected.column}:`), JSON.stringify(exported));
  assert.equal(core.graph("start Ready;", "main.takt", {}, true).ok, true);
});

test("общий UI: активный корень и нормализованный ключ импорта не подменяются старым текстом", async () => {
  const { core } = await bridges();
  const active = "\n\n\nstart Broken {";
  const expected = core.graph(active).error;
  const root = core.graph(active, "main.takt", { "main.takt": "start Stale;" }, true);
  assert.deepEqual([root.error.file, root.error.line, root.error.column], ["main.takt", expected.line, expected.column]);
  const child = "\n\n\n\nmodel Bad { start Broken {";
  const childExpected = core.graph(child).error;
  const value = core.graph('import "child.takt"; start Run;', "main.takt", { "./child.takt": child }, true);
  assert.deepEqual([value.error.file, value.error.line, value.error.column], ["child.takt", childExpected.line, childExpected.column]);
});
