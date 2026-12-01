// Remote QA adapter: original assertions; no route/mock or local server.
const sessionRaw=await (await import('node:fs/promises')).readFile('/private/tmp/takt-2854-qa-web/session.json','utf8');
// Настоящая страница и Worker; только учётная запись заменена локальным ответом.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(fileURLToPath(new URL('file:///Users/pastor/.codex/worktrees/70a8/Takt/web/static')));
const artifacts = process.env.TAKT_UI_ARTIFACTS || '/tmp/takt741-ui';
await mkdir(artifacts,{recursive:true});
const wasm = process.argv[2];
assert.ok(wasm,'нужен свежий WASM');
const source = `model Meter {
 in level: u8; out observed: u8; var total: u16 := 0;
 start Idle { always { observed := level; total := total + level; } ref Run: level > 0; }
 state Run { always { observed := level; total := total + level; } ref Idle: level = 0; }
}
start Main = Meter | Meter;`;
const browser = await chromium.launch({headless:true,...(process.env.TAKT_CHROMIUM?{executablePath:process.env.TAKT_CHROMIUM}:{})});
console.log('Chromium ready');
try {
 const page = await browser.newPage({viewport:{width:1440,height:1000},locale:"ru-RU"});
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 page.on('console',m=>{if(m.type()==='error')console.error(m.text());});
 await page.addInitScript(session=>localStorage.setItem('takt.session.v1',session),sessionRaw); await page.addInitScript(({source})=>{
  
  localStorage.setItem('takt.lang','ru');
  localStorage.setItem('takt.ui.panel','none');
  localStorage.setItem('takt.ui.treeShown','0');
  localStorage.setItem('takt.ui.diagnostics','0');
  localStorage.setItem('takt:panels:v1',JSON.stringify({legend:{when:'hidden'},minimap:{when:'hidden'}}));
  localStorage.setItem('takt.draft.v1',JSON.stringify({source,scenario:'[{"in_ports":{"level":3}},{"in_ports":{"level":7}}]'}));
 },{source});
 console.log('Opening page');
 page.on('response',r=>console.log('NET',r.status(),r.url().split('?')[0])); page.on('worker',w=>console.log('WORKER',w.url())); await page.goto('https://pastor.axatel.ru/takt/');
 await page.waitForFunction(()=>document.querySelector('#editor')?.getAttribute('contenteditable')==='true' && !document.querySelector('#version').textContent.includes('загрузка'));
 console.log('Opening simulation');
 await page.locator('#show-simulation').click();
 const step=page.locator('[data-run="step"]');
 await page.locator('#simio').click();
 await page.locator('#sim-record').click();
 await page.locator('#simio').click();
 await step.click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===2);
 await page.locator('#signals').click();
 await page.locator('#signals-inputs button').first().dblclick();
 await page.locator('.signal-input').fill('0');
 await page.locator('.signal-input').press('Enter');
 await step.click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===3);
 await page.locator('#history-tick').selectOption('1');
 assert.match(await page.locator('#history-status').textContent(),/History|История/);
 await page.locator('#signals-inputs button').first().dblclick();
 assert.equal(await page.locator('.signal-input').count(),0,'в истории ввод закрыт');
 const before = await page.locator('#signals-inputs button').first().getAttribute('aria-label');
 assert.match(before,/3/);
 await page.locator('#history-tick').selectOption('2');
 assert.match(await page.locator('#signals-inputs button').first().getAttribute('aria-label'),/0/);
 // Входим именно в первый экземпляр, а не во все Meter сразу.
 await page.locator('#signals-close').click();
 await page.locator('#sheet .node[data-name="Main"]').dblclick();
 const names = await page.locator('#sheet .node').evaluateAll(nodes=>nodes.map(node=>node.dataset.name));
 assert.equal(names.length,2);
 await page.locator('#sheet .node').first().dblclick();
 assert.deepEqual(await page.locator('#sheet .node.running').evaluateAll(nodes=>nodes.map(node=>node.dataset.name)),['Idle']);
 assert.equal(await page.locator('#sheet .edge-group.taken').count(),1);
 await page.locator('#scheme-up').click();
 await page.locator('#sheet .node').nth(1).dblclick();
 assert.deepEqual(await page.locator('#sheet .node.running').evaluateAll(nodes=>nodes.map(node=>node.dataset.name)),['Run']);
 assert.equal(await page.locator('#sheet .edge-group.taken').count(),0);
 await page.locator('#history-tick').selectOption('1');
 assert.deepEqual(await page.locator('#sheet .node.running').evaluateAll(nodes=>nodes.map(node=>node.dataset.name)),['Run']);
 await page.locator('#signals').click();
 await page.locator('#history-live').click();
 assert.equal(await page.locator('#history-live').isDisabled(),true);
 // Запись продолжает расти во время просмотра, а выбранный кадр остаётся прежним.
 await page.locator('#simio').click();
 await page.locator('#history-tick').selectOption('1');
 await step.click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===4);
 assert.equal(await page.locator('#history-tick').inputValue(),'1');
 assert.match(await page.locator('#signals-inputs button').first().getAttribute('aria-label'),/3/);
 assert.match(await page.locator('#sim-record-count').textContent(),/3/);
 await page.locator('#history-live').click();
 await page.locator('#simio').click();
 await page.locator('#budget').fill('8');
 await page.locator('[data-run="run"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===9);
 // Первый и последний кадр автоматического прогона доступны без повторного запуска.
 await page.locator('#history-tick').selectOption('1');
 await page.screenshot({path:path.join(artifacts,'first.png')});
 await page.locator('#history-tick').selectOption('8');
 await page.screenshot({path:path.join(artifacts,'desktop.png')});
 await page.setViewportSize({width:375,height:812});
 await page.screenshot({path:path.join(artifacts,'narrow.png')});
 assert.ok(await page.locator('#history-live').isVisible());
 assert.ok(await page.locator('#history-tick').isVisible());
 // Вытеснение выбранного кадра при автоматическом прогоне возвращает живой режим.
 const scenarioBefore = await page.locator('#scenario').textContent();
 await page.locator('#budget').fill('520');
 await page.locator('[data-run="run"]').click();
 await page.waitForFunction(()=>document.querySelector('#history-limit').textContent.includes('20'));
 assert.equal(await page.locator('#history-tick option').count(),501);
 assert.equal(await page.locator('#history-tick').inputValue(),'live');
 await page.locator('#history-tick').selectOption('21');
 await page.locator('#history-tick').selectOption('520');
 assert.equal(await page.locator('#scenario').textContent(),scenarioBefore);
 // Реальная правка модели инвалидирует кадры и подпись режима.
 console.log('Opening simulation');
 await page.locator('#show-simulation').click();
 await page.locator('#editor').fill(source+'\n');
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===1);
 console.log('Opening simulation');
 await page.locator('#show-simulation').click();
 await step.click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===2);
 await page.locator('#history-tick').selectOption('1');
 await page.locator('[data-run="reset"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#history-tick option').length===1);
 assert.equal(await page.locator('#history-live').isDisabled(),true);
 assert.deepEqual(errors,[]);
 console.log('Реальный UI 1440/375: шаги, порция, запись, read-only, возврат, правка/reset: PASS');
} catch(error) {console.error(error); throw error;} finally {await browser.close();}
