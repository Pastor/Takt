// Run explicitly with the current WASM and an installed Playwright module:
// node web/tests/phys-browser-tests.mjs <core.wasm> <playwright/index.mjs> [screenshot.png]
// The fixture HTTP server serves real production modules and a real Worker/WASM.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [wasmPath, playwrightPath, screenshot] = process.argv.slice(2);
if (!wasmPath || !playwrightPath) throw new Error("Expected core WASM and Playwright module paths");
const { chromium } = await import(pathToFileURL(resolve(playwrightPath)));
const root = resolve(new URL("../static", import.meta.url).pathname);
const example = new URL("../../examples/phys/conveyor/", import.meta.url);
const fixture = Object.fromEntries(await Promise.all(["controller.takt", "controller.takt-phys", "controller_run.json", "controller_faults.json"].map(async name => [name, await readFile(new URL(name, example), "utf8")])));
const kinds = { "controller.takt": "takt", "controller.takt-phys": "phys", "controller_run.json": "scenario", "controller_faults.json": "scenario" };
const project = { id: "phys-browser-fixture", revision: 1, files: Object.keys(fixture).map(name => ({ name, kind: kinds[name] })) };
const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><link rel="stylesheet" href="/static/app.css"><title>Phys integration</title><body><main class="work"><button id="anchor">Project</button></main><script type="module">
import { ProjectPhys } from '/static/project-phys.js';
import { ProjectMedia } from '/static/project-media.js';
import { load } from '/static/i18n.js';
await load('ru');
window.demo = new ProjectPhys(document.querySelector('#anchor'), () => ({ wasmUrl: '/wasm', lang: 'ru', files: {}, frequency: 20 }));
window.oldMedia = new ProjectMedia(document.querySelector('#anchor'));
window.project = ${JSON.stringify(project)};
demo.setProject(project); oldMedia.setProject(project, 'owner'); window.fixtureReady = true;
</script></body></html>`;
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname === "/") { response.setHeader("Content-Type", "text/html"); response.end(html); return; }
    if (url.pathname === "/wasm") { response.setHeader("Content-Type", "application/wasm"); response.end(await readFile(wasmPath)); return; }
    const file = url.pathname.match(/^\/api\/projects\/phys-browser-fixture\/files\/([^/]+)$/)?.[1];
    if (file && Object.hasOwn(fixture, file)) { response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify({ text: fixture[file], revision: 1 })); return; }
    if (url.pathname.startsWith("/static/")) {
      const path = resolve(root, url.pathname.slice(8));
      if (!path.startsWith(`${root}/`)) { response.writeHead(403).end(); return; }
      response.setHeader("Content-Type", ({ ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".woff2": "font/woff2" })[extname(path)] ?? "application/octet-stream"); response.end(await readFile(path)); return;
    }
    response.writeHead(404).end();
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.fixtureReady);
  assert.equal(await page.evaluate(() => demo.button.hidden), false);
  await page.evaluate(() => demo.setProject({ ...project, files: project.files.filter(file => file.kind !== "phys") }));
  assert.equal(await page.evaluate(() => demo.button.hidden), true);
  await page.evaluate(() => demo.setProject(project));
  await page.getByRole("button", { name: "Физическая симуляция", exact: true }).click();
  const scenario = page.locator('.project-phys [data-field="scenario"]');
  await page.waitForFunction(() => !demo.scenario.disabled);
  await scenario.selectOption("controller_faults.json");
  await page.waitForFunction(() => demo.viewer.renderer !== null || demo.viewer.phase === "error");
  assert.notEqual(await page.evaluate(() => demo.viewer.phase), "error", await page.evaluate(() => demo.viewer.message.textContent));
  assert.equal(await page.evaluate(() => demo.viewer.frame.index), 0);
  await page.getByRole("button", { name: "Шаг вперёд", exact: true }).click();
  await page.waitForFunction(() => demo.viewer.frame?.index === 1);
  await page.getByRole("button", { name: "Запустить", exact: true }).click();
  await page.waitForFunction(() => demo.viewer.frame?.index >= 18);
  await page.getByRole("button", { name: "Остановить", exact: true }).click();
  await page.waitForFunction(() => demo.viewer.phase === "paused");
  const status = await page.evaluate(() => demo.viewer.message.textContent);
  assert.match(status, /Двигатель ленты: команда 1, ход 0/);
  assert.match(status, /заклинивание/);
  assert.match(status, /Проходной датчик: зона 0 → вход 0/);
  assert.equal(await page.locator('.phys-viewer [role="status"]').getAttribute('aria-live'), 'polite');
  const statusBox = await page.locator('.phys-viewer [role="status"]').boundingBox();
  assert.ok(statusBox.height > 0 && statusBox.y >= 0 && statusBox.y + statusBox.height < 900);
  const index = await page.evaluate(() => demo.viewer.frame.index);
  const expected = await page.evaluate(() => ({ ports: demo.viewer.frame.ports, world: demo.viewer.frame.world }));
  await page.getByRole("button", { name: "Шаг назад", exact: true }).click();
  await page.waitForFunction(index => demo.viewer.frame?.index === index - 1 && demo.viewer.phase === "paused", index);
  await page.getByRole("button", { name: "Шаг вперёд", exact: true }).click();
  await page.waitForFunction(index => demo.viewer.frame?.index === index, index);
  assert.deepEqual(await page.evaluate(() => ({ ports: demo.viewer.frame.ports, world: demo.viewer.frame.world })), expected);
  assert.equal(await page.locator(".phys-canvas").count(), 1);
  if (screenshot) await page.screenshot({ path: screenshot });
  await page.setViewportSize({ width: 420, height: 860 });
  const controls = ['play', 'reset', 'back', 'next', 'frequency', 'speed'];
  for (const control of controls) {
    const box = await page.evaluate(control => { const node = demo.viewer[control], rect = node.getBoundingClientRect(); return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, visible: getComputedStyle(node).visibility }; }, control);
    assert.ok(box.width > 0 && box.height > 0 && box.x >= 0 && box.x + box.width <= 420 && box.y >= 0 && box.y + box.height <= 860, `${control} must fit a narrow viewport: ${JSON.stringify(box)}`);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 420));
  await scenario.selectOption("controller_run.json");
  await page.waitForFunction(() => demo.viewer.renderer !== null || demo.viewer.phase === "error");
  assert.notEqual(await page.evaluate(() => demo.viewer.phase), "error");
  await page.locator('.phys-toolbar input').fill('10');
  await page.locator('.phys-toolbar input').dispatchEvent('change');
  await page.waitForFunction(() => demo.viewer.renderer !== null && demo.viewer.frequency.value === '10');
  await page.locator('.phys-toolbar select').selectOption('0.5');
  await page.getByRole("button", { name: "Шаг вперёд", exact: true }).click();
  await page.waitForFunction(() => demo.viewer.frame?.index === 1);
  await page.getByRole("button", { name: "Запустить", exact: true }).click();
  await page.waitForFunction(() => demo.viewer.frame?.index >= 4);
  await page.getByRole("button", { name: "Остановить", exact: true }).click();
  await page.waitForFunction(() => demo.viewer.phase === 'paused');
  const narrowStatus = await page.locator('.phys-viewer [role="status"]').boundingBox();
  assert.ok(narrowStatus.height > 0 && narrowStatus.y >= 0 && narrowStatus.y + narrowStatus.height < 860);
  if (screenshot) await page.screenshot({ path: screenshot.replace(/\.png$/, '-narrow.png') });
  await page.evaluate(() => oldMedia.open());
  await page.waitForFunction(() => demo.panel.hidden);
  assert.equal(await page.evaluate(() => demo.viewer.worker === null), true);
  assert.equal(await page.evaluate(() => oldMedia.panel.hidden), false);
  await page.evaluate(() => oldMedia.close());
  await page.evaluate(() => demo.open());
  await page.waitForFunction(() => !demo.scenario.disabled);
  await scenario.selectOption("controller_run.json");
  await page.waitForFunction(() => demo.viewer.renderer !== null || demo.viewer.phase === "error");
  assert.notEqual(await page.evaluate(() => demo.viewer.phase), "error", await page.evaluate(() => demo.viewer.message.textContent));
  const centering = await page.evaluate(async () => {
    const { PhysRenderer } = await import('/static/phys/renderer.js');
    const root = document.createElement('div'); document.body.append(root);
    const plan = { name: 'Centered GOST symbols', space: { width: 10, height: 10 }, bodies: [], drives: [],
      nodes: Array.from({ length: 5 }, (_, i) => ({ id: 'lamp_' + i, screen: true, pose: { x: 100 + i * 40, y: 100 }, shape: { kind: 'circle', radius: 13, text: String(i), font: 'small' } })) };
    const frame = { ports: {}, observations: {}, world: { bodies: {}, faults: [] } };
    const originalReady = Object.getOwnPropertyDescriptor(document.fonts, 'ready');
    let release; const delayed = new Promise(resolve => { release = resolve; });
    Object.defineProperty(document.fonts, 'ready', { configurable: true, get: () => delayed });
    const first = new PhysRenderer(root, plan, []); first.draw(frame);
    let staleCalls = 0; first.centerLabels = () => { staleCalls++; };
    const next = new PhysRenderer(root, plan, []); next.draw(frame);
    release(); await delayed; await Promise.resolve();
    if (originalReady) Object.defineProperty(document.fonts, 'ready', originalReady); else delete document.fonts.ready;
    await document.fonts.ready;
    const results = [];
    for (const width of [1008, 420]) {
      root.style.width = width + 'px'; root.style.height = width * 713 / 1008 + 'px'; next.centerLabels();
      for (const text of next.svg.querySelectorAll('text')) {
        const style = getComputedStyle(text), context = document.createElement('canvas').getContext('2d');
        context.font = [style.fontStyle, style.fontVariant, style.fontWeight, style.fontSize, style.fontFamily].join(' ');
        const ink = context.measureText(text.textContent);
        results.push({ width, digit: text.textContent, x: Number(text.getAttribute('x')) + (ink.actualBoundingBoxRight - ink.actualBoundingBoxLeft) / 2,
          y: Number(text.getAttribute('y')) + (ink.actualBoundingBoxDescent - ink.actualBoundingBoxAscent) / 2, font: style.fontFamily });
      }
    }
    root.remove(); return { staleCalls, results, fontLoaded: [...document.fonts].some(font => font.family === 'GOST Type A' && font.status === 'loaded') };
  });
  assert.equal(centering.staleCalls, 0, 'a late font callback must never touch a detached renderer');
  assert.equal(centering.fontLoaded, true);
  for (const result of centering.results) { assert.match(result.font, /GOST Type A/); assert.ok(Math.abs(result.x) < 0.000001 && Math.abs(result.y) < 0.000001, JSON.stringify(result)); }
  const projection = await page.evaluate(async () => {
    const { PhysRenderer } = await import('/static/phys/renderer.js');
    const { readPhys } = await import('/static/phys/schema.js');
    const root = document.createElement('div'); document.body.append(root);
    const plan = readPhys(JSON.stringify({ format: 'takt-phys', version: 1, name: 'Signed position projection', model: 'model.takt', scenarios: [{ name: 'Run', file: 'model_run.json' }], space: { width: 20, height: 20, unit: 'm' },
      presentation: { camera: { scale: 20, origin: { x: 100, y: 613 } }, clips: [{ id: 'window', parent: 'child', shape: { kind: 'rect', width: 4, height: 4 } }] },
      bodies: [
        { id: 'parent', initial: { x: 2, y: 3 }, shape: { kind: 'rect', width: 2, height: 3 }, drawing: { scale: { x: -2, y: -3 }, offset: { x: 10, y: 10 } } },
        { id: 'child', parent: 'parent', initial: { x: 1, y: 2 }, shape: { kind: 'circle', radius: 1 }, drawing: { scale: { x: -1, y: -1 } } },
      ], nodes: [{ id: 'caption', parent: 'child', pose: { x: 0.5, y: 0.5 }, clip: 'window', shape: { kind: 'text', text: 'Координата', font: 'body' } }] }));
    const frame = { ports: {}, observations: {}, world: { bodies: { parent: { x: 2, y: 3, angle: 0 }, child: { x: 1, y: 2, angle: 0 } }, faults: [] } };
    const before = JSON.stringify(frame), renderer = new PhysRenderer(root, plan, []); renderer.draw(frame);
    await document.fonts.ready;
    const group = id => renderer.svg.querySelector('[data-id="' + id + '"]');
    const matrix = id => { const m = group(id).transform.baseVal.consolidate().matrix; return { x: m.e, y: m.f, a: m.a, b: m.b || 0, c: m.c || 0, d: m.d }; };
    const rectangle = group('parent').querySelector('rect'), clip = renderer.svg.querySelector('clipPath rect'), text = group('caption').querySelector('text');
    const attributes = (node, names) => Object.fromEntries(names.map(name => [name, Number(node.getAttribute(name))]));
    const result = { parent: matrix('parent'), child: matrix('child'), caption: matrix('caption'), rectangle: attributes(rectangle, ['width', 'height']),
      clip: attributes(clip, ['x', 'y', 'width', 'height']), radius: Number(group('child').querySelector('circle').getAttribute('r')),
      font: getComputedStyle(text).fontFamily, text: text.textContent, worldUnchanged: before === JSON.stringify(frame), images: renderer.svg.querySelectorAll('image').length };
    root.remove(); return result;
  });
  assert.deepEqual(projection.parent, { x: 220, y: 593, a: 1, b: 0, c: 0, d: 1 });
  assert.deepEqual(projection.child, { x: 200, y: 633, a: 1, b: 0, c: 0, d: 1 });
  assert.deepEqual(projection.caption, { x: 210, y: 623, a: 1, b: 0, c: 0, d: 1 });
  assert.deepEqual(projection.rectangle, { width: 40, height: 60 });
  assert.deepEqual(projection.clip, { x: 160, y: 593, width: 80, height: 80 });
  assert.equal(projection.radius, 20);
  assert.match(projection.font, /GOST Type A/);
  assert.equal(projection.text, 'Координата');
  assert.equal(projection.worldUnchanged, true);
  assert.equal(projection.images, 0);
  console.log('PASS: signed XY position, parent inheritance, clip, upright GOST and unchanged world', JSON.stringify(projection));
  const packed = await page.evaluate(async () => {
    const { Bridge } = await import('/static/bridge.js');
    const { readPhys } = await import('/static/phys/schema.js');
    const { readPhysScenario } = await import('/static/phys/scenario.js');
    const { BridgeModel, PhysSession } = await import('/static/phys/session.js');
    const { PhysRenderer } = await import('/static/phys/renderer.js');
    const source = 'in bits:[bool;2]; var flags:[bool;2]:=0; out published:[bool;2]; start Run {always {flags:=bits;published:=flags;}ref Run;}';
    const plan = readPhys(JSON.stringify({ format: 'takt-phys', version: 1, name: 'Packed readonly captions', model: 'model.takt', scenarios: [{ name: 'Run', file: 'model_run.json' }], space: { width: 10, height: 10, unit: 'm' }, steps: 4,
      nodes: [{ id: 'caption', shape: { kind: 'text', text: '${bits[0]} / ${flags[1]} / ${published[0]} / ${indexWhere(bits, true) + 1}' } }] }));
    const scenario = readPhysScenario('{"format":"takt-phys-scenario","version":1,"events":[{"at":0,"inputs":{"bits":3}}]}');
    const bridge = await Bridge.load('/wasm');
    const model = new BridgeModel(bridge, { source, files: { 'model.takt': source }, scenario: '', frequency: plan.frequency, steps: plan.steps });
    const session = new PhysSession(plan, scenario, model), root = document.createElement('div'); document.body.append(root);
    try {
      session.open(); const renderer = new PhysRenderer(root, plan, [...session.ports.fields.values()]);
      const show = () => { renderer.draw(session.current()); return renderer.svg.querySelector('text').textContent; };
      const initial = show(); session.forward(); const next = show(), expected = JSON.stringify(session.current());
      await session.restore(0); const restored = show(); session.forward(); const replayed = show();
      return { initial, next, restored, replayed, exact: expected === JSON.stringify(session.current()), images: renderer.svg.querySelectorAll('image').length };
    } finally { session.close(); root.remove(); }
  });
  assert.deepEqual(packed, { initial: 'false / false / false / 0', next: 'true / true / true / 1', restored: 'false / false / false / 0', replayed: 'true / true / true / 1', exact: true, images: 0 });
  console.log('PASS: actual WASM packed input/variable/output SVG captions and exact rewind');
  await page.evaluate(() => demo.setProject({ id: 'different', files: [] }));
  assert.equal(await page.evaluate(() => demo.viewer.worker === null && demo.panel.hidden), true);
  for (const size of [64, 65]) {
    await page.evaluate(async size => {
      const { PhysViewer } = await import('/static/phys-viewer.js');
      const { t } = await import('/static/i18n.js');
      window.packedViewer = new PhysViewer(document.querySelector('main'), { t });
      const source = `in sensors:[bool;${size}]; out seen:[bool;${size}]; start Run {always{seen:=sensors;}ref Run;}`;
      const sensors = [{ id: 'high', body: 'load', axis: 'x', min: 0, max: 2, mode: 'level', input: { port: 'sensors', bit: 63 } }];
      if (size === 65) sensors.push({ id: 'last', body: 'load', axis: 'x', min: 0, max: 2, mode: 'level', input: { port: 'sensors', bit: 64 } });
      const plan = { format: 'takt-phys', version: 1, name: 'Packed feedback', model: 'packed.takt', scenarios: [{ name: 'Run', file: 'run.json' }], space: { width: 3, height: 3, unit: 'm' }, frequency: 10, steps: 8,
        bodies: [{ id: 'load', initial: { x: 1, y: 1 }, shape: { kind: 'rect', width: 0.3, height: 0.6 } }], sensors };
      packedViewer.open({ plan: JSON.stringify(plan), scenario: JSON.stringify({ format: 'takt-phys-scenario', version: 1, duration: 0.5, events: [] }), files: { 'packed.takt': source }, wasmUrl: '/wasm', frequency: 10 });
    }, size);
    await page.waitForFunction(() => packedViewer.phase === 'paused' || packedViewer.phase === 'error');
    assert.notEqual(await page.evaluate(() => packedViewer.phase), 'error', await page.evaluate(() => packedViewer.message.textContent));
    await page.evaluate(() => packedViewer.command('step'));
    await page.waitForFunction(() => packedViewer.frame?.index === 1 || packedViewer.phase === 'error');
    assert.notEqual(await page.evaluate(() => packedViewer.phase), 'error', await page.evaluate(() => packedViewer.message.textContent));
    assert.deepEqual(await page.evaluate(() => packedViewer.frame.inputs.sensors), size === 64 ? '9223372036854775808' : ['9223372036854775808', 1]);
    await page.evaluate(() => packedViewer.command('step'));
    await page.waitForFunction(() => packedViewer.frame?.index === 2);
    const packedExpected = await page.evaluate(() => packedViewer.frame);
    await page.evaluate(() => packedViewer.command('back'));
    await page.waitForFunction(() => packedViewer.frame?.index === 1 && packedViewer.phase === 'paused');
    await page.evaluate(() => packedViewer.command('step'));
    await page.waitForFunction(() => packedViewer.frame?.index === 2);
    assert.deepEqual(await page.evaluate(() => packedViewer.frame), packedExpected);
    await page.evaluate(() => { packedViewer.close(); packedViewer.root.remove(); });
  }
  assert.deepEqual(errors, []);
  console.log("PASS: conditional button, scenario selection, actual Worker/WASM, controls, exact rewind, GIF coexistence, project cancellation, packed64/65 feedback and rewind");
} finally {
  await browser?.close(); await new Promise(resolve => server.close(resolve));
}
