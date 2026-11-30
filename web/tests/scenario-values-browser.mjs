// Настоящая страница и Worker; только учётная запись заменена локальным ответом.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(fileURLToPath(new URL('../static/',import.meta.url)));
const artifacts = process.env.TAKT_UI_ARTIFACTS || '/tmp/takt745-ui';
await mkdir(artifacts,{recursive:true});
const wasm = process.argv[2];
assert.ok(wasm,'нужен свежий WASM');
const source = `enum Mode { Off, On = 3 }
struct Packet { data: [[u8;2];2], signed: i64 }
model Meter {
 in enabled: bit; in mode: Mode; in wide: u64; in signed: i64; in packet: Packet;
 out observed: u64; out packet_seen: u8;
 start Run { always { observed := wide; packet_seen := packet.data[1][1]; } ref Run; }
}
start Main = Meter | Meter;`;
const server = createServer(async (req,res)=>{
 try {
  const name = new URL(req.url,'http://localhost').pathname;
  if(name==='/version.json'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({wasm:'/takt.wasm'}));return;}
  if(name==='/takt.wasm'){res.setHeader('Content-Type','application/wasm');res.end(await readFile(wasm));return;}
  if(name.startsWith('/api/')){res.setHeader('Content-Type','application/json');res.end(JSON.stringify(name.endsWith('/me')?{login:'local-test',role:'user',has_password:true,used_bytes:0,quota_bytes:100000}:[]));return;}
  const file = path.resolve(root, `.${name==='/'?'/index.html':decodeURIComponent(name)}`);
  if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
  res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':file.endsWith('.json')?'application/json':'application/octet-stream');
  res.end(await readFile(file));
 } catch {res.writeHead(404).end();}
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
console.log('HTTP ready',server.address());
const browser = await chromium.launch({headless:true,...(process.env.TAKT_CHROMIUM?{executablePath:process.env.TAKT_CHROMIUM}:{})});
console.log('Chromium ready');
try {
 const page = await browser.newPage({viewport:{width:1440,height:1000}});
 const errors=[]; page.on('pageerror',error=>errors.push(String(error)));
 const scenario='[{"in_ports":{"wide":3,"mode":3},"time_ms":9,"_step":"first"},{"in_ports":{"wide":7},"time_ms":11},{}]';
 await page.addInitScript(({source,scenario})=>{
  localStorage.setItem('takt.session.v1',JSON.stringify({access:'local',refresh:'local',login:'local-test',role:'user'}));
  localStorage.setItem('takt.lang','ru');
  localStorage.setItem('takt.ui.treeShown','0');
  localStorage.setItem('takt.ui.diagnostics','0');
  localStorage.setItem('takt.rows','0.9');
  localStorage.setItem('takt.rows.legend','0.9');
  localStorage.setItem('takt.ui.panel','none');
  localStorage.setItem('takt.draft.v1',JSON.stringify({source,scenario}));
 },{source,scenario});
 await page.goto(`http://127.0.0.1:${server.address().port}/`);
 await page.waitForFunction(()=>document.querySelector('#editor')?.getAttribute('contenteditable')==='true' && !document.querySelector('#version').textContent.includes('загрузка'));
 await page.locator('#show-simulation').click();
 await page.locator('#simio').click();
 await page.locator('#scenario-edit').click();
 await page.waitForSelector('.scenario-value[data-port="wide"]');
 const row = name => page.locator(`.scenario-value[data-port="${name}"]`);
 const exact = await page.locator('.scenario-value').evaluateAll(nodes=>nodes.map(n=>n.dataset.port).find(n=>n.startsWith('@')&&n.endsWith(':wide')));
 assert.ok(exact,'есть адрес отдельного экземпляра');
 await row(exact).locator('legend input').check();
 await row(exact).locator('.sim-io-field').fill('18446744073709551616');
 assert.equal(await row(exact).getAttribute('aria-invalid'),'true');
 assert.match(await row(exact).locator('output').textContent(),/18446744073709551615/);
 // Ошибочный ввод не запускает ни одного такта.
 await page.locator('[data-run="step"]').click();
 assert.equal(await page.locator('#history-tick option').count(),1);
 await row(exact).locator('.sim-io-field').fill('18446744073709551615');
 await row(exact).locator('.sim-io-field').press('Tab');
 await row('signed').locator('legend input').check();
 await row('signed').locator('.sim-io-field').fill('-9223372036854775808');
 await row('signed').locator('.sim-io-field').press('Tab');
 await row('enabled').locator('legend input').check();
 await row('enabled').locator('select').selectOption('1');
 const packets = await page.locator('.scenario-value').evaluateAll(nodes=>nodes.map(n=>n.dataset.port).filter(n=>n.startsWith('@')&&n.endsWith(':packet')));
 assert.equal(packets.length,2);
 for (const [index,address] of packets.entries()) {
  await row(address).locator('legend input').check();
  const nested = row(address).locator('.sim-io-field');
  await nested.nth(3).fill(String(254+index)); await nested.nth(3).press('Tab');
  await nested.nth(4).fill('-9223372036854775808'); await nested.nth(4).press('Tab');
 }
 await page.locator('#scenario-apply').click();
 await page.locator('#scenario-fields > button').scrollIntoViewIfNeeded();
 assert.equal(await page.locator('textarea[name="in_ports"]').isVisible(),false);
 await page.screenshot({path:path.join(artifacts,'desktop.png'),fullPage:true});
 const mode = page.locator('#scenario-fields > button');
 await mode.click();
 const inputJSON=page.locator('#scenario-fields textarea[name="in_ports"]');
 const before=await inputJSON.inputValue();
 assert.match(before,/18446744073709551615/);
 assert.match(before,/-9223372036854775808/);
 assert.match(before, /255/);
 await inputJSON.fill('{');
 assert.equal(await inputJSON.getAttribute('aria-invalid'),'true');
 await mode.click(); assert.equal(await inputJSON.isVisible(),true,'ошибка не теряется при смене режима');
 await inputJSON.fill('{"mode":2}');
 assert.equal(await inputJSON.getAttribute('aria-invalid'),'true');
 await inputJSON.fill(before); await mode.click();
 assert.equal(await row(exact).locator('.sim-io-field').inputValue(),'18446744073709551615');
 // Порядок и время соседних шагов переживают оба режима.
 await page.locator('#scenario-next').click(); await mode.click();
 assert.equal(await page.locator('textarea[name="_step"]').inputValue(),'');
 assert.equal(await inputJSON.inputValue(),'{"wide":7}');
 await mode.click(); await page.locator('#scenario-prev').click();
 // Настоящие Worker/WASM: точный адрес меняет только один экземпляр.
 await page.locator('[data-run="step"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===2).catch(async error=>{console.log('state',await page.locator('#trace').textContent(),await page.locator('.scenario-value-error').allTextContents(),errors);throw error;});
 await page.locator('#signals').click();
 await page.waitForSelector('#signals-outputs button');
 const outputs=await page.locator('#signals-outputs button').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
 assert.ok(outputs.some(value=>value.includes('18446744073709551615')),outputs.join('\n'));
 assert.ok(outputs.some(value=>value.endsWith('= 3')),outputs.join('\n'));
 assert.ok(outputs.some(value=>value.endsWith('= 254')),outputs.join('\n'));
 assert.ok(outputs.some(value=>value.endsWith('= 255')),outputs.join('\n'));
 // Именованное наблюдение читает тот же точный снимок составного сценария.
 const signalView = page.locator('.signal-view');
 const namedRows = page.locator('.signal-named-table tbody tr[data-signal-key]');
 await signalView.selectOption('table');
 const observedRows = namedRows.filter({hasText:'::observed'});
 assert.equal(await observedRows.count(),2);
 assert.deepEqual(await observedRows.locator('td:nth-child(2)').allTextContents(),['18446744073709551615','3']);
 await observedRows.first().locator('input').check();
 await signalView.selectOption('waves');
 assert.equal(await namedRows.count(),1);
 assert.equal(await namedRows.locator('.signal-wave-value').textContent(),'18446744073709551615');
 await namedRows.locator('.signal-wave-value').click();
 assert.equal(await page.locator('#history-tick').inputValue(),'1');
 await page.locator('#history-live').click();
 const trace = await page.locator('#trace').textContent();
 await page.locator('#scenario-restart').click();
 await page.locator('[data-run="step"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===2).catch(async error=>{console.log('state',await page.locator('#trace').textContent(),await page.locator('.scenario-value-error').allTextContents(),errors);throw error;});
 assert.equal(await page.locator('#trace').textContent(),trace,'сброс и повтор дают прежнюю трассу');
 await page.locator('#signals-close').click();
 // Общая страница сохраняет формы, живую сессию и историю при проверке свойств.
 await page.locator('#scenario-edit').click();
 const debug = page.locator('#debug-stop');
 await debug.locator('summary').click();
 const instance = await debug.locator('[data-debug="instance"] option').evaluateAll(options => options.find(option => option.textContent.includes('Meter')).value);
 await debug.locator('[data-debug="instance"]').selectOption(instance);
 await debug.locator('[data-debug="state"]').selectOption('Run');
 await debug.locator('[data-debug="arm"]').click();
 assert.match(await debug.locator('[data-debug="status"]').textContent(), /включён/);
 await page.locator('#scenario-edit').click();
 await row(exact).waitFor();
 await page.locator('[data-run="step"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===2);
 const scenarioBeforeVerify = await page.locator('#scenario').innerText();
 const historyBeforeVerify = await page.locator('#history-tick option').count();
 const stopBeforeVerify = await debug.locator('[data-debug="status"]').textContent();
 assert.match(stopBeforeVerify, /Условный останов после такта 1/);
 for (const width of [1440,375]) {
 await page.setViewportSize({width,height:900});
 await page.locator('#showverify').click();
 const verify = page.locator('#verify-panel');
 await verify.getByRole('button', {name:'Проверить',exact:true}).click();
 await verify.locator('.verify-summary').waitFor();
 assert.match(await verify.innerText(), /свойств нет.*Доказательство не установлено/s);
 await verify.getByRole('button', {name:'Закрыть',exact:true}).click();
 assert.equal(await page.locator('#scenario').innerText(), scenarioBeforeVerify);
 assert.equal(await page.locator('#history-tick option').count(), historyBeforeVerify);
 assert.equal(await row(exact).locator('.sim-io-field').inputValue(),'18446744073709551615');
 assert.equal(await debug.locator('[data-debug="status"]').textContent(), stopBeforeVerify);
 // Verify сохраняет выбранную диаграмму вместе с формой и остановом.
 await page.locator('#signals').click();
 assert.equal(await signalView.inputValue(),'waves');
 assert.equal(await namedRows.locator('.signal-wave-value').textContent(),'18446744073709551615');
 await page.screenshot({path:path.join(artifacts,`signals-verify-stop-${width}.png`),fullPage:true});
 await page.locator('#signals-close').click();
 }
 await page.locator('#history-tick').selectOption('1');
 assert.equal(await page.locator('#history-live').isDisabled(), false);
 await page.locator('#history-live').click();
 assert.equal(await page.locator('#history-live').isDisabled(), true);
 await page.locator('#scenario-edit').click();
 await debug.locator('[data-debug="clear"]').click();
 await page.locator('#scenario-edit').click();
 await row(exact).waitFor();
 await page.setViewportSize({width:375,height:844});
 await row(exact).scrollIntoViewIfNeeded();
 await page.screenshot({path:path.join(artifacts,'narrow.png'),fullPage:true});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 // Экспорт через буфер исходного сценария и импорт настоящим файловым контролом.
 const exported = await page.locator('#scenario').innerText();
 assert.match(exported,/"time_ms": 9|"time_ms":9/);
 assert.match(exported,/"time_ms": 11|"time_ms":11/);
 await page.locator('#scenario-import').setInputFiles({name:'roundtrip.json',mimeType:'application/json',buffer:Buffer.from(exported)});
 await page.locator('#scenario-edit').click();
 await page.waitForSelector('.scenario-value[data-port="wide"]');
 assert.equal(await row(exact).locator('.sim-io-field').inputValue(),'18446744073709551615');
 assert.deepEqual(errors,[]);
 console.log('PASS full client, Worker/WASM, exact bounds, enum/JSON, nested fields, modes, instances, time/order, reset/replay, import/export, verify/history/stop coexistence, desktop/narrow');
} finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
