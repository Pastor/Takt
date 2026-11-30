// Настоящая страница и Worker; только учётная запись заменена локальным ответом.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || 'playwright');
const root = process.env.TAKT_STATIC_ROOT || path.resolve(fileURLToPath(new URL('../static/',import.meta.url)));
const artifacts = process.env.TAKT_UI_ARTIFACTS || '/tmp/takt747-ui';
await mkdir(artifacts,{recursive:true});
const wasm = process.argv[2];
assert.ok(wasm,'нужен свежий WASM');
const source = `struct Packet { wide: u64, trail: [u16; 2] }
model Meter {
 in level: u8; out observed: u8; out on: bool;
 var wide: u64 := 18446744073709551615;
 var packet: Packet := {18446744073709551615, {7, 8}};
 ${Array.from({length: 80}, (_, i) => `var extra${i}: u16 := ${i};`).join('\n')}
 start Idle { always { observed := level; on := level > 0; packet.trail[0] := packet.trail[0] + 1; } ref Run: level > 0; }
 state Run { always { observed := level; on := level > 0; packet.trail[0] := packet.trail[0] + 1; } ref Idle: level = 0; }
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
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.addInitScript(({source})=>{
  localStorage.setItem('takt.session.v1',JSON.stringify({access:'local',refresh:'local',login:'local-test',role:'user'}));
  localStorage.setItem('takt.lang','ru');
  localStorage.setItem('takt.ui.panel','none');
  localStorage.setItem('takt.ui.treeShown','0');
  localStorage.setItem('takt.ui.diagnostics','0');
  localStorage.setItem('takt:panels:v1',JSON.stringify({legend:{when:'hidden'},minimap:{when:'hidden'}}));
  localStorage.setItem('takt.draft.v1',JSON.stringify({source,scenario:'[{"in_ports":{"level":3}},{"in_ports":{"level":7}}]'}));
 },{source});
 await page.goto(`http://127.0.0.1:${server.address().port}/`);
 await page.waitForFunction(()=>document.querySelector('#editor')?.getAttribute('contenteditable')==='true' && !document.querySelector('#version').textContent.includes('загрузка'));
 assert.equal(await page.locator('.signal-view').count(),1,'регрессия: именованное представление сигналов отсутствует');
 await page.locator('#show-simulation').click();
 const step=page.locator('[data-run="step"]');
 await step.click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===2);
 await page.locator('#signals').click();
 const view=page.locator('.signal-view');
 await view.selectOption('table');
 const rows=page.locator('.signal-named-table tbody tr[data-signal-key]');
 assert.ok(await rows.count()>160,'много сигналов двух экземпляров');
 const filter=page.locator('.signal-explorer-tools input');
 await filter.fill('::wide');
 assert.equal(await rows.count(),2);
 const names=await rows.locator('td:first-child').allTextContents();
 assert.notEqual(names[0],names[1]);
 assert.deepEqual(await rows.locator('td:nth-child(2)').allTextContents(),['18446744073709551615','18446744073709551615']);
 await rows.locator('input').first().check();
 await filter.fill('::packet');
 assert.equal(await rows.count(),10,'фильтр раскрывает совпавшие вложенные имена');
 await filter.fill('');
 const packets=rows.filter({hasText:'::packet'});
 assert.equal(await packets.count(),2);
 await packets.first().locator('button').click();
 assert.equal(await packets.count(),4);
 assert.match(await packets.nth(1).textContent(),/wide.*18446744073709551615/);
 await packets.nth(2).locator('button').click();
 assert.match(await packets.nth(3).textContent(),/trail\[0\].*8/);
 await packets.nth(3).locator('input').check();
 await packets.first().locator('input').check();
 await filter.fill('::on');
 await rows.first().locator('input').check();
 await page.locator('.signal-explorer-tools select').selectOption('instance');
 await filter.fill('::packet');
 await page.locator('[data-signal-column="variables"]').click();
 assert.equal(await rows.count(),0,'скрытая группа не проходит фильтр');
 await page.locator('[data-signal-column="variables"]').click();
 await filter.fill('');
 await step.click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===3);
 await view.selectOption('waves');
 assert.equal(await rows.count(),4,'выбранные сигналы, агрегат и отдельный член');
 for (const group of ['inputs','outputs','variables']) await page.locator(`[data-signal-column="${group}"]`).click();
 assert.equal(await rows.count(),0,'все группы скрыты');
 for (const group of ['inputs','outputs','variables']) await page.locator(`[data-signal-column="${group}"]`).click();
 assert.equal(await rows.count(),4,'возврат групп сохраняет выбор');
 const trail=rows.filter({hasText:'trail[0]'});
 assert.deepEqual(await trail.locator('.signal-wave-value').allTextContents(),['8','9']);
 // Нажатие значения выбирает тот же сохранённый кадр, не посылая ввод.
 const sent=[];
 await page.evaluate(()=>{const send=Worker.prototype.postMessage; window.signalTestMessages=[];Worker.prototype.postMessage=function(message,...args){window.signalTestMessages.push(message.type);return send.call(this,message,...args);};});
 await trail.locator('.signal-wave-value').first().click();
 assert.equal(await page.locator('#history-tick').inputValue(),'1');
 assert.deepEqual(await page.evaluate(()=>window.signalTestMessages),sent);
 await view.selectOption('table');
 await filter.fill('packet.trail[0]');
 assert.match(await rows.first().textContent(),/8/);
 await filter.fill('::packet');
 await page.screenshot({path:path.join(artifacts,'table-desktop.png')});
 await view.selectOption('waves');
 await filter.fill('');
 await page.screenshot({path:path.join(artifacts,'waves-desktop.png')});
 await page.setViewportSize({width:375,height:812});
 await filter.fill('');
 await page.screenshot({path:path.join(artifacts,'waves-narrow.png')});
 assert.ok(await view.isVisible());
 assert.ok(await filter.isVisible());
 const box=await page.locator('#panel-signals').boundingBox();
 assert.ok(box.x>=0 && box.x+box.width<=375,'панель помещается в узкий холст');
 // Компактные блоки и двойной щелчок живого ввода по-прежнему работают.
 await page.locator('#history-live').click();
 await view.selectOption('compact');
 assert.equal(await page.locator('#signals-inputs button').first().evaluate(node=>node.getBoundingClientRect().height),16);
 await page.locator('#signals-inputs button').first().dblclick();
 await page.locator('.signal-input').fill('0');
 await page.locator('.signal-input').press('Enter');
 await step.click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===4);
 await view.selectOption('table');
 await filter.fill('::level');
 assert.deepEqual(await rows.locator('td:nth-child(2)').allTextContents(),['0','7']);
 await view.selectOption('waves');
 await filter.fill('');
 const digital=rows.filter({hasText:'::on'});
 assert.deepEqual(await digital.locator('.signal-wave-value').evaluateAll(nodes=>nodes.map(node=>node.dataset.level)),['high','high','low']);
 const scenarioBefore=await page.locator('#scenario').textContent();
 await page.locator('#history-tick').selectOption('1');
 await page.locator('#budget').fill('520');
 await page.locator('[data-run="run"]').click();
 await page.waitForFunction(()=>document.querySelector('#history-tick option:last-child')?.value==='520');
 const retained=await page.locator('#history-tick option').count()-1;
 assert.ok(retained>0 && retained<=500);
 const firstTick=await page.locator('#history-tick option').nth(1).getAttribute('value');
 assert.ok(Number(firstTick)>1,'ограничение объёма/числа кадров вытеснило начало');
 assert.equal(await page.locator('#history-tick').inputValue(),'live');
 assert.equal(await rows.first().locator('.signal-wave-value').count(),retained);
 const nameX=(await rows.first().locator('td').first().boundingBox()).x;
 await page.locator('.signal-explorer').evaluate(node=>{node.scrollLeft=node.scrollWidth;});
 assert.ok(Math.abs((await rows.first().locator('td').first().boundingBox()).x-nameX)<1,'имя закреплено при прокрутке тактов');
 await page.locator('.signal-explorer').evaluate(node=>{node.scrollLeft=0;});
 await rows.first().locator('.signal-wave-value').first().click();
 assert.equal(await page.locator('#history-tick').inputValue(),firstTick);
 console.log('History retained',retained,'first tick',firstTick);
 assert.equal(await page.locator('#scenario').textContent(),scenarioBefore);
 // Reload сохраняет вид/выбор, но не буфер истории.
 await page.reload();
 await page.waitForFunction(()=>document.querySelector('.signal-view')?.value==='waves');
 await page.locator('#show-simulation').click();
 await step.click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===2);
 await page.locator('#signals').click();
 assert.equal(await rows.count(),4,'выбор сигналов переживает reload');
 await view.selectOption('table');
 await page.screenshot({path:path.join(artifacts,'table-narrow.png')});
 assert.deepEqual(errors,[]);
 console.log('UI/Worker/WASM 1440/375: таблица, агрегаты, u64, экземпляры, фильтры, скрытые группы, диаграммы, выбор/вытеснение, настройки и компактный ввод: PASS');
} finally {await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
