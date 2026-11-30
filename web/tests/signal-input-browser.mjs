// Блок входа -> настоящий Worker -> свежий WASM -> один экземпляр модели.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || "playwright");
const root = path.resolve(fileURLToPath(new URL("../static/", import.meta.url)));
const wasm = process.argv[2];
assert.ok(wasm, "передайте свежий takt_wasm.wasm");
const artifacts = process.env.TAKT_UI_ARTIFACTS || "/tmp/takt-732-ui";
await mkdir(artifacts, { recursive: true });
const original = await readFile(path.join(root, "index.html"), "utf8");
const markup = original.match(/<div id="panel-signals"[\s\S]*?<output id="signals-detail"[\s\S]*?<\/div>/)[0];
const source = `model Meter {
 in level: u8; in signed: i8; in enabled: bit; in armed: bool; in wide: u64;
 in ratio: float; in gain: q(8,8); in hold: duration;
 out observed: u8; var total: u16 := 0;
 start Run { always { observed := level; total := total + level; } ref Run; }
}
start Main = Meter | Meter;`;
const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app.css"></head><body>
<div id="scheme" class="scheme" style="height:90vh;width:100%;position:relative"><div class="tool-dock tool-dock-tr" data-dock="tr">${markup}</div></div>
<button id="next">Step</button><button id="outside">Outside</button>
<script type="module">
import { SignalPanel } from '/signal-panel.js';
import { use, t } from '/i18n.js';
const dictionary = await (await fetch('/i18n/ru.json')).json(); use('ru', dictionary, dictionary);
const byId = id => document.getElementById(id);
const worker = new Worker('/worker.js', { type: 'module' });
const panel = new SignalPanel({root:byId('panel-signals'),area:byId('scheme'),inputs:byId('signals-inputs'),outputs:byId('signals-outputs'),variables:byId('signals-variables'),sort:byId('signals-sort'),empty:byId('signals-empty'),detail:byId('signals-detail')}, {t, storage:localStorage, send(request,inputId){ worker.postMessage({type:'inputs',...session(),...request,inputId}); }});
const session = () => ({wasmUrl:'/module.wasm',source:${JSON.stringify(source)},scenario:'[{"in_ports":{"level":3}},{"in_ports":{"level":4}}]',steps:20,signalEpoch:panel.epoch});
window.panel = panel; window.messages = []; window.ticks = 0;
window.directInputs = request => worker.postMessage({type:'inputs',...session(),...request});
worker.onmessage = ({data}) => {
 window.messages.push(data);
 if(data.type==='opened'){panel.receive(data,true);window.ready=true;}
 if(data.type==='lines'){panel.receive(data);window.ticks++;}
 if(data.type==='inputsSet'||data.type==='inputsRefused') panel.inputResult(data);
};
byId('panel-signals').hidden=false;
byId('next').onclick=()=>worker.postMessage({type:'step',...session()});
window.reset = () => {panel.invalidate();worker.postMessage({type:'reset'});worker.postMessage({type:'open',...session()});};
worker.postMessage({type:'open',...session()});
</script></body></html>`;
const server = createServer(async (request, response) => {
  try {
    const name = new URL(request.url, "http://localhost").pathname;
    if (name === "/") { response.setHeader("Content-Type", "text/html"); response.end(html); return; }
    if (name === "/module.wasm") { response.setHeader("Content-Type", "application/wasm"); response.end(await readFile(wasm)); return; }
    const local = path.resolve(root, `.${decodeURIComponent(name)}`);
    if (!local.startsWith(root + path.sep)) { response.writeHead(403).end(); return; }
    response.setHeader("Content-Type", name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" : name.endsWith(".json") ? "application/json" : "application/octet-stream");
    response.end(await readFile(local));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ headless:true, ...(process.env.TAKT_CHROMIUM ? {executablePath:process.env.TAKT_CHROMIUM} : {}) });
try {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  const errors = []; page.on('pageerror', error => errors.push(String(error)));
  page.on('console', message=>{if(message.type()==='error')console.error(message.text());});
  page.on('requestfailed', request=>console.error('Request failed',request.url(),request.failure()));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(()=>window.ready || window.messages?.some(m=>m.type==='failed')).catch(async error=>{ console.error('Page errors', errors, await page.evaluate(()=>window.messages)); throw error; });
  assert.equal(await page.evaluate(()=>window.ready),true,JSON.stringify(await page.evaluate(()=>window.messages)));
  const ids = await page.evaluate(()=>panel.current.inputs.filter(s=>s.field.name.endsWith(':level')).map(s=>s.id));
  assert.equal(ids.length,2);
  const input = page.locator('.signal-input');
  await page.locator(`#signals-inputs [data-signal-id="${ids[0]}"]`).dblclick();
  assert.equal(await input.count(),1);
  await input.fill('42');
  await page.waitForFunction(()=>messages.some(m=>m.type==='inputsSet'));
  const accepted = await page.evaluate(()=>messages.filter(m=>m.type==='inputsSet').length);
  await input.fill('256');
  assert.equal(await input.getAttribute('aria-invalid'),'true');
  assert.match(await page.locator('#signals-detail').textContent(),/255/);
  assert.equal(await page.evaluate(()=>messages.filter(m=>m.type==='inputsSet').length),accepted);
  // Программный шаг оставляет фокус в поле: потоковый снимок не стирает ошибочный ввод.
  await page.evaluate(()=>document.getElementById('next').click());
  await page.waitForFunction(()=>ticks===1);
  assert.equal(await input.inputValue(),'256');
  assert.equal(await page.locator(':focus').getAttribute('data-signal-id'),ids[0]);
  assert.deepEqual(await page.evaluate(()=>panel.current.outputs.filter(s=>s.name.endsWith('::observed')).map(s=>s.value)),['42','3']);
  await input.press('Enter'); assert.equal(await input.count(),1);
  await input.fill('255');
  await input.press('Enter'); assert.equal(await input.count(),0);
  await page.locator('#next').click(); await page.waitForFunction(()=>ticks===2);
  assert.deepEqual(await page.evaluate(()=>panel.current.outputs.filter(s=>s.name.endsWith('::observed')).map(s=>s.value)),['255','4']);
  await page.locator('#signals-outputs button').first().dblclick(); assert.equal(await input.count(),0);
  // Клавиатурный вход и точное число за пределом JS: без округления.
  const wide = await page.evaluate(()=>panel.current.inputs.find(s=>s.field.name.endsWith(':wide')).id);
  await page.locator(`#signals-inputs [data-signal-id="${wide}"]`).press('Enter');
  await input.fill('18446744073709551616');
  assert.equal(await input.getAttribute('aria-invalid'),'true');
  await input.fill('18446744073709551615');
  await input.press('Escape'); assert.equal(await input.count(),0);
  await page.locator('#next').click(); await page.waitForFunction(()=>ticks===3);
  assert.equal(await page.evaluate(()=>panel.current.inputs.find(s=>s.field.name.endsWith(':wide')).value),'18446744073709551615');
  const armed = await page.evaluate(()=>panel.current.inputs.find(s=>s.field.name.endsWith(':armed')).id);
  await page.locator(`#signals-inputs [data-signal-id="${armed}"]`).dblclick();
  await input.fill('1'); assert.equal(await input.getAttribute('aria-invalid'),'true');
  await input.fill('true'); await page.locator('#outside').click(); assert.equal(await input.count(),0);
  await page.locator('#next').click(); await page.waitForFunction(()=>ticks===4);
  assert.equal(await page.evaluate(id=>panel.current.inputs.find(s=>s.id===id).value,armed),'true');
  await page.evaluate(()=>{
    const address = name=>panel.current.inputs.find(s=>s.field.name.endsWith(':'+name)).field.name;
    directInputs({in_ports:{[address('ratio')]:0.00001,[address('gain')]:{fixed_repr:'32767'},[address('hold')]:{duration_ns:'1'}}});
  });
  await page.locator('#next').click(); await page.waitForFunction(()=>ticks===5);
  for (const [name, expected] of [['ratio','0.00001'],['gain','127.99609375'],['hold','0.000001']]) {
    const id = await page.evaluate(name=>panel.current.inputs.find(s=>s.field.name.endsWith(':'+name)).id,name);
    await page.locator(`#signals-inputs [data-signal-id="${id}"]`).dblclick();
    assert.equal(await input.inputValue(),expected);
    if (name === 'hold') {
      assert.match(await input.getAttribute('aria-label'), /мс/);
      assert.match(await page.locator('#signals-detail').textContent(), /мс/);
    }
    const before = await page.evaluate(()=>messages.filter(m=>m.type==='inputsSet').length);
    await input.press('Enter');
    assert.equal(await input.count(),0);
    assert.equal(await page.evaluate(()=>messages.filter(m=>m.type==='inputsSet').length),before,'неизменённое точное поле ничего не отправляет');
  }
  for (const viewport of [{width:1440,height:900},{width:375,height:820}]) {
    await page.setViewportSize(viewport);
    await page.locator(`#signals-inputs [data-signal-id="${ids[0]}"]`).dblclick();
    await input.fill('256');
    const box = await input.boundingBox(); assert.ok(box.width>=32 && box.x>=0 && box.x+box.width<=viewport.width);
    await page.screenshot({path:path.join(artifacts,`input-${viewport.width}.png`)});
    await input.press('Escape');
  }
  await page.locator(`#signals-inputs [data-signal-id="${ids[0]}"]`).dblclick();
  // Низкий холст ограничивает панель до 144 px: пояснение не перекрывает ввод.
  await page.evaluate(()=>{document.querySelector('#scheme').style.height='160px';document.querySelector('#panel-signals').style.maxHeight='144px';});
  await input.click();
  await input.fill('37');
  assert.equal(await input.evaluate(e=>{const r=e.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e;}),true);
  assert.equal(await input.getAttribute('aria-invalid'),'false');
  await page.evaluate(()=>reset()); await page.waitForFunction(()=>panel.epoch===1&&messages.filter(m=>m.type==='opened').length===2);
  assert.equal(await input.count(),0);
  assert.deepEqual(errors,[]);
  console.log('Signal input browser: live value, boundaries, ID isolation, scenario, Enter/Escape/blur, streaming focus, reset, exact raw values/no-op and two viewports passed.');
} finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
