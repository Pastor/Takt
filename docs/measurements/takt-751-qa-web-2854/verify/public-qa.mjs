// Remote QA adapter: public assertions; no response fabrication or local server.
const sessionRaw=await (await import('node:fs/promises')).readFile('/private/tmp/takt-2854-qa-web/session.json','utf8');
// Настоящий клиент и WASM; только учётная запись и пустой список проектов локальны.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || 'playwright');
const root = fileURLToPath(new URL('file:///Users/pastor/.codex/worktrees/70a8/Takt/web/static'));
const wasm = process.env.TAKT_VERIFY_WASM || fileURLToPath(new URL('file:///Users/pastor/.codex/worktrees/70a8/Takt/target/precheck/wasm32-unknown-unknown/wasm/takt_wasm.wasm'));
const out = process.env.TAKT_UI_ARTIFACTS || '/private/tmp/takt-743-ui';
await mkdir(out,{recursive:true});
const fixture = await readFile(new URL('file:///Users/pastor/.codex/worktrees/70a8/Takt/web/tests/data/verify-all-statuses.takt'),'utf8');
const browser=await chromium.launch({headless:true, ...(process.env.TAKT_CHROMIUM ? {executablePath:process.env.TAKT_CHROMIUM}:{})});
try {
  // Сценарий проверяет русские подписи: язык контекста не зависит от сборки Chromium.
  const page=await browser.newPage({viewport:{width:1440,height:1000},locale:'ru-RU'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(session=>localStorage.setItem('takt.session.v1',session),sessionRaw); await page.addInitScript(()=>{
    localStorage.setItem('takt.lang','ru');
    
  });
  page.on('response',r=>console.log('NET',r.status(),r.url().split('?')[0])); page.on('worker',w=>console.log('WORKER',w.url())); await page.goto('https://pastor.axatel.ru/takt/');
  await page.locator('#editor[contenteditable=true]').waitFor();
  // Открытие verify происходит после main/wire и полного восстановления редактора.
  await page.waitForFunction(()=>document.getElementById('version').textContent.includes('0.19.0'));
  await page.locator('#editor').fill(fixture);
  const panel=page.locator('#verify-panel');
  const open=()=>page.locator('#showverify').click();
  const run=async()=>{await panel.getByRole('button',{name:'Проверить',exact:true}).click();await panel.locator('.verify-summary').waitFor();};
  await open(); await run();
  assert.match(await panel.innerText(),/Проверка неполна/);
  for(const status of ['proven','violated','unsupported','budget_exhausted','not_checked']) assert.equal(await panel.locator(`[data-status=${status}]`).count(),1);
  assert.match(await panel.innerText(),/не исполнимый|не исполним|а не исполнимый/);
  await page.screenshot({path:path.join(out,'desktop.png')});
  await panel.locator('[data-status=violated]').getByRole('button',{name:'В исходник',exact:true}).last().click();
  assert.equal(await panel.isVisible(),false);
  assert.equal(await page.evaluate(()=>getSelection().anchorNode?.parentElement?.closest('#editor')!==null),true);
  await open();
  await panel.locator('[data-status=violated]').getByRole('button',{name:'На схему',exact:true}).first().click();
  await page.locator('#scheme').waitFor({state:'visible'});
  assert.ok(await page.locator('#sheet .node.selected').count()>0);
  await page.screenshot({path:path.join(out,'scheme.png')});
  await open();
  await page.setViewportSize({width:375,height:844});
  await panel.locator('.verify-body').evaluate(n=>n.scrollTop=0);
  assert.ok(await panel.evaluate(n=>n.scrollWidth<=n.clientWidth));
  await page.screenshot({path:path.join(out,'narrow.png')});
  await panel.locator('[data-status=violated] h4').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(out,'narrow-trace.png')});
  await panel.getByRole('button',{name:'Закрыть',exact:true}).click();
  // Возврат в исходник через полосу страницы.
  await page.locator('#show-simulation').click();
  await page.locator('#editor').fill(': [LTL] G A; start A;');
  await open(); await run(); assert.match(await panel.innerText(),/Все выбранные свойства доказаны/);
  await panel.getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.locator('#editor').fill('start A;');
  await open(); assert.match(await panel.innerText(),/Модель изменилась/); await run();
  assert.match(await panel.innerText(),/свойств нет/);
  assert.doesNotMatch(await panel.innerText(),/Все выбранные свойства доказаны/);
  await panel.getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.locator('#editor').fill(': [LTL] F B; start A; state B;');
  await open();
  // Настоящий worker задержан сетью: редактирование до его ответа.
  let release;
  const blocked=new Promise(resolve=>release=resolve);
  await page.route('**/verify-worker.js*',async route=>{await blocked;await route.continue();});
  await panel.getByRole('button',{name:'Проверить',exact:true}).click();
  await page.locator('#editor').evaluate(n=>{n.textContent=': [LTL] G A; start A;';n.dispatchEvent(new InputEvent('input',{bubbles:true}));});
  release(); await page.unrouteAll({behavior:'wait'});
  assert.equal(await panel.locator('.verify-summary').count(),0);
  assert.match(await panel.innerText(),/Модель изменилась/);
  await run(); assert.match(await panel.innerText(),/Все выбранные свойства доказаны/);
  await panel.getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.locator('#editor').fill('var x: bit := 0; : [LTL] G A; start A { ref B: x = 1; } state B;');
  await open(); await run();
  assert.match(await panel.innerText(), /Нарушено в абстракции/);
  assert.match(await panel.innerText(), /Условия переходов игнорируются/);
  assert.match(await panel.innerText(), /а не исполнимый сценарий/);
  assert.equal(await panel.getByRole('button',{name:/Воспроизвести/}).count(),0);
  await panel.getByRole('button',{name:'Закрыть',exact:true}).click();
  await page.locator('#editor').fill('model Inner { start A { : [LTL] F B; } state B; } start Root = Inner;');
  await open(); await run();
  assert.match(await panel.innerText(), /Декларация модели: Inner · A/);
  await panel.getByRole('button',{name:'На схему',exact:true}).first().click();
  assert.match(await page.locator('#crumbs').innerText(), /Inner/);
  assert.ok(await page.locator('#sheet .node.selected').count()>0);
  await open();
  await page.locator('#lang').evaluate(n=>{n.value='en';n.dispatchEvent(new Event('change'));});
  await page.waitForFunction(()=>document.getElementById('verify-title').textContent==='Property verification');
  assert.doesNotMatch(await panel.innerText(), /verify\./);
  await panel.getByRole('button',{name:'Close',exact:true}).click();
  await page.locator('#lang').evaluate(n=>{n.value='ru';n.dispatchEvent(new Event('change'));});
  await page.locator('#show-simulation').click();
  await page.locator('#editor').fill('start A {');
  await open();
  await panel.getByRole('button',{name:'Проверить',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#verify-panel .verify-status').textContent==='Проверка не выполнена.');
  assert.equal(await panel.locator('.verify-summary').count(),0);
  // Отмена прекращает поток и не создаёт частичного доказательства.
  await panel.getByRole('button',{name:'Проверить',exact:true}).evaluate(button=>{button.click();const cancel=[...document.querySelectorAll('#verify-panel button')].find(b=>b.textContent==='Прервать');if(!cancel)throw new Error('Cancel missing while running');cancel.click();});
  assert.match(await panel.innerText(), /Проверка прервана/);
  assert.equal(await panel.locator('.verify-summary').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: real client/WASM, five statuses, source/diagram, desktop/narrow, empty/success, edit during worker load, spurious lasso, nested declaration, RU/EN, diagnostic, cancellation; no page errors');
}finally {await browser.close();}
