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
