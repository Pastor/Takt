// Настоящий клиент и WASM; только учётная запись и пустой список проектов локальны.
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || 'playwright');
const root = fileURLToPath(new URL('../static/', import.meta.url));
const wasm = process.env.TAKT_VERIFY_WASM || fileURLToPath(new URL('../../target/precheck/wasm32-unknown-unknown/wasm/takt_wasm.wasm', import.meta.url));
const out = process.env.TAKT_UI_ARTIFACTS || '/private/tmp/takt-743-ui';
await mkdir(out,{recursive:true});
const fixture = await readFile(new URL('./data/verify-all-statuses.takt', import.meta.url),'utf8');
const server = createServer(async (request,response) => {
  try {
    const name = new URL(request.url,'http://localhost').pathname;
    if(name === '/version.json') { response.setHeader('Content-Type','application/json'); response.end(JSON.stringify({wasm:'/takt.wasm'})); return; }
    if(name.startsWith('/api/')) {
      response.setHeader('Content-Type','application/json');
      response.end(JSON.stringify(name==='/api/me'?{login:'local-test',role:'user',has_password:true,used_bytes:0,quota_bytes:100000}:[])); return;
    }
    const local = name==='/takt.wasm'?wasm:path.resolve(root,'.'+(name==='/'?'/index.html':decodeURIComponent(name)));
    if(local!==wasm && !local.startsWith(root)) { response.writeHead(403).end(); return; }
    const types={'.html':'text/html','.js':'text/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm','.svg':'image/svg+xml'};
    response.setHeader('Content-Type',types[path.extname(local)]||'application/octet-stream');
    response.end(await readFile(local));
  }catch {response.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true, ...(process.env.TAKT_CHROMIUM ? {executablePath:process.env.TAKT_CHROMIUM}:{})});
try {
  // Сценарий проверяет русские подписи: язык контекста не зависит от сборки Chromium.
  const page=await browser.newPage({viewport:{width:1440,height:1000},locale:'ru-RU'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
    localStorage.setItem('takt.lang','ru');
    localStorage.setItem('takt.session.v1',JSON.stringify({access:'local',refresh:'local',login:'local-test',role:'user'}));
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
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
  await page.setViewportSize({width:390,height:844});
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
  await page.route('**/verify-worker.js',async route=>{await blocked;await route.continue();});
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
  // Неподдержанная версия ответа - отказ интерфейса, а не успех.
  await page.route('**/verify-worker.js',route=>route.fulfill({contentType:'text/javascript',body:
    'self.onmessage=({data})=>self.postMessage({id:data.id,reply:{ok:true,revision:data.request.revision,filename:data.request.filename,report:{schema_version:2},nodes:[]}})'}));
  await panel.getByRole('button',{name:'Проверить',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#verify-panel .verify-status').textContent.includes('версия контракта'));
  assert.equal(await panel.locator('.verify-summary').count(),0);
  await page.unrouteAll();
  // Отмена прекращает поток и не создаёт частичного доказательства.
  let unblock;
  const delay=new Promise(resolve=>unblock=resolve);
  await page.route('**/verify-worker.js',async route=>{await delay;await route.continue();});
  await panel.getByRole('button',{name:'Проверить',exact:true}).click();
  await panel.getByRole('button',{name:'Прервать',exact:true}).click();
  unblock(); await page.unrouteAll({behavior:'wait'});
  assert.match(await panel.innerText(), /Проверка прервана/);
  assert.equal(await panel.locator('.verify-summary').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: real client/WASM, five statuses, source/diagram, desktop/narrow, empty/success, edit during worker load, spurious lasso, nested declaration, RU/EN, diagnostic, unsupported schema, cancellation; no page errors');
}finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
