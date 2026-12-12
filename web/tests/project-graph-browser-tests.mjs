// Run after scripts/build-scheme-host.py <fixture-directory>:
// node web/tests/project-graph-browser-tests.mjs <core.wasm> <playwright/index.mjs> <scheme-host.html> [screenshot.png]
// This serves real production Scheme/Bridge modules and the actual WASM locally.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [wasm, playwright, host, screenshot] = process.argv.slice(2);
const exportWasm = process.env.TAKT_EXPORT_WASM ?? wasm.replace(/takt_wasm\.wasm$/, "takt_wasm_export.wasm");
if (!wasm || !playwright || !host) throw new Error("Expected WASM, Playwright and generated host HTML");
const { chromium } = await import(pathToFileURL(resolve(playwright)));
const root = resolve(new URL("../static", import.meta.url).pathname);
const html = await readFile(host);
const boot = `
import { main } from './scheme-host.js';
import { Bridge } from './bridge.js';
import * as layout from './layout.js';
window.scheme = await main();
window.bridge = await Bridge.load('/wasm');
window.source = 'import { Machine as Left, Machine as Right, Motor as Rotor } from "lib.takt"; start Run = Left | Right;';
window.files = { 'main.takt': source, 'lib.takt': 'model Motor { start Idle { ref Moving; } state Moving; } model Machine { start Work = Motor; }' };
window.graph = bridge.graph(source, 'main.takt', files, true);
if (!graph.ok) throw new Error(JSON.stringify(graph));
const stored = layout.placeAll(graph); stored.project = 'main.takt';
window.leaves = graph.sheets.filter(sheet => sheet.nodes.some(node => node.name === 'Idle'));
layout.place(stored, leaves[0].path, 'Idle', 120, 180);
layout.place(stored, leaves[1].path, 'Idle', 420, 300);
scheme.setLayout(stored); scheme.setGraph(graph);
window.session = bridge.simOpen(source, '', 0, files, 2);
if (!session.ok) throw new Error(JSON.stringify(session));
const tick = bridge.simTick(session.id, 1).frames[0]; bridge.simClose(session.id);
scheme.setRunning(tick.active, tick.next, tick.transitions, tick.checks);
window.fixtureReady = true;
`;
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname === "/") { response.setHeader("Content-Type", "text/html"); response.end(html); return; }
    if (url.pathname === "/export-wasm") { response.setHeader("Content-Type", "application/wasm"); response.end(await readFile(exportWasm)); return; }
    if (url.pathname === "/wasm") { response.setHeader("Content-Type", "application/wasm"); response.end(await readFile(wasm)); return; }
    if (url.pathname === "/scheme-host-boot.js") { response.setHeader("Content-Type", "text/javascript"); response.end(boot); return; }
    const path = resolve(root, url.pathname.slice(1));
    if (!path.startsWith(`${root}/`)) { response.writeHead(403).end(); return; }
    response.setHeader("Content-Type", ({ ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".woff2": "font/woff2" })[extname(path)] ?? "application/octet-stream");
    response.end(await readFile(path));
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
  const node = name => page.locator(`#sheet .node[data-name="${name}"]`);
  const workerReply = await page.evaluate(() => new Promise((resolve, reject) => {
    const worker = new Worker('/worker.js', {type:'module'});
    const timeout = setTimeout(() => { worker.terminate(); reject(new Error('export Worker timeout')); }, 10000);
    worker.onerror = error => { clearTimeout(timeout); worker.terminate(); reject(new Error(error.message)); };
    worker.onmessage = ({data}) => {
      if (data.type !== 'exported') return;
      clearTimeout(timeout); worker.terminate(); resolve(data.reply);
    };
    worker.postMessage({type:'export', id:829, exportUrl:'/export-wasm', request:{files:{...files,'main.takt-ui':scheme.text()},main_file:'main.takt',formats:['svg']}});
  }));
  assert.equal(workerReply.ok,true,JSON.stringify(workerReply));
  assert.equal(workerReply.files.length,6);
  const rootAt = await page.evaluate(() => scheme.current().nodes.map(node => [node.name, node.x, node.y]));
  await node("Run").dblclick();
  await node("Left#1").dblclick();
  await node("Work").dblclick();
  assert.equal(await page.evaluate(() => scheme.current().key), await page.evaluate(() => leaves[0].path));
  assert.equal(await node("Moving").evaluate(node => node.classList.contains("running")), true);
  assert.equal(await page.evaluate(() => scheme.counts.get("Moving")), 1);
  const before = await page.evaluate(() => scheme.current().nodes.find(node => node.name === "Idle").x);
  const box = await node("Idle").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 65, box.y + box.height / 2 + 35, { steps: 8 }); await page.mouse.up();
  const after = await page.evaluate(() => scheme.current().nodes.find(node => node.name === "Idle").x);
  assert.notEqual(after, before, "настоящая тяга меняет координаты первого экземпляра");
  const saved = await page.evaluate(() => scheme.text());
  await page.locator("#scheme-up").click(); await page.locator("#scheme-up").click();
  await node("Right#1").dblclick(); await node("Work").dblclick();
  assert.equal(await page.evaluate(() => scheme.current().key), await page.evaluate(() => leaves[1].path));
  assert.equal(await page.evaluate(() => scheme.current().nodes.find(node => node.name === "Idle").x), 420);
  assert.equal(await page.evaluate(() => scheme.counts.get("Moving")), 1);
  await page.evaluate(text => {
    scheme.setLayout(JSON.parse(text));
    scheme.setGraph(bridge.graph(source, 'main.takt', files, true));
  }, saved);
  assert.equal(await page.evaluate(() => scheme.current().key), await page.evaluate(() => leaves[1].path), "перестроение графа сохраняет путь экземпляра");
  await page.locator("#scheme-up").click(); await page.locator("#scheme-up").click(); await page.locator("#scheme-up").click();
  assert.deepEqual(await page.evaluate(() => scheme.current().nodes.map(node => [node.name, node.x, node.y])), rootAt);
  await node("Run").dblclick(); await node("Left#1").dblclick(); await node("Work").dblclick();
  assert.equal(await page.evaluate(() => scheme.current().nodes.find(node => node.name === "Idle").x), after);
  if (screenshot) await page.screenshot({ path: screenshot });
  await page.setViewportSize({ width: 420, height: 860 });
  assert.equal(await page.locator("#scheme-up").isVisible(), true);
  await page.locator("#scheme").focus();
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => scheme.trail.length), 3);
  assert.deepEqual(errors, []);
  process.stdout.write("PASS: actual WASM/export Worker, nested imported aliases, exact runtime highlight, isolated drag, roundtrip, return coordinates, 1280px pointer / 420px keyboard\n");
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
