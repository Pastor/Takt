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
 out observed: u64;
 start Run { always { observed := wide; } ref Run; }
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
  localStorage.setItem('takt.lang','ru');
  localStorage.setItem('takt.ui.treeShown','0');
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
 await row('packet').locator('legend input').check();
 const nested = row('packet').locator('.sim-io-field');
 await nested.nth(3).fill('255'); await nested.nth(3).press('Tab');
 await nested.nth(4).fill('-9223372036854775808'); await nested.nth(4).press('Tab');
 await page.locator('#scenario-apply').click();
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
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===2);
 await page.locator('#signals').click();
 const outputs=await page.locator('#signals-outputs button').allTextContents();
 assert.ok(outputs.some(value=>value.includes('18446744073709551615')),outputs.join('\n'));
 assert.ok(outputs.some(value=>value.endsWith('= 3')),outputs.join('\n'));
 const trace = await page.locator('#trace').textContent();
 await page.locator('#scenario-restart').click();
 await page.locator('[data-run="step"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===2);
 assert.equal(await page.locator('#trace').textContent(),trace,'сброс и повтор дают прежнюю трассу');
 await page.locator('#signals-close').click();
 await page.setViewportSize({width:390,height:844});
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
 console.log('PASS full client, Worker/WASM, exact bounds, enum/JSON, nested fields, modes, instances, time/order, reset/replay, import/export, desktop/narrow');
} finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
