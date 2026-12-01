// Remote QA adapter: original assertions; no route/mock or local server.
const sessionRaw=await (await import('node:fs/promises')).readFile('/private/tmp/takt-2854-qa-web/session.json','utf8');
// Полный клиент и настоящий Worker/WASM, только локальный сервер и локальная учётка.
// TAKT_UI_STATIC позволяет прогнать ту же регрессию на исходной панели.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(process.env.TAKT_UI_STATIC || fileURLToPath(new URL('file:///Users/pastor/.codex/worktrees/70a8/Takt/web/static')));
const wasm = process.argv[2]; assert.ok(wasm, 'передайте свежий WASM');
const artifacts = process.env.TAKT_UI_ARTIFACTS || '/tmp/takt-746-ui';
await mkdir(artifacts, { recursive: true });
const valid = 'var n: u8 := 0; start Run { always { n := n + 1; } ref Run; }';
const invalid = 'start Run {';
const files = { 'first.takt': invalid, 'second.takt': valid, 'readme.md': '# Local explanation' };
const metadata = { id:1, name:'Local', level:'edit', revision:1, main_file:'first.takt', files:Object.keys(files).map(name => ({name, kind:name.endsWith('.md')?'markdown':'takt'})) };
const qaSession=JSON.parse(sessionRaw);
async function qaApi(path,method='GET',body,status=200){const r=await fetch('https://pastor.axatel.ru/takt/api/'+path,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+qaSession.access},...(body?{body:JSON.stringify(body)}:{})});assert.equal(r.status,status);console.log('API',method,path,r.status);return r.status===204?null:r.json();}
for(const p of await qaApi('projects'))if(p.name==='QA2854 diagnostics')await qaApi(`projects/${p.id}`,'DELETE',null,204);
const qaProject=await qaApi('projects','POST',{name:'QA2854 diagnostics'},201);
for(const [name,text] of Object.entries(files))await qaApi(`projects/${qaProject.id}/files/${name}`,'PUT',{text});
await qaApi(`projects/${qaProject.id}`,'PATCH',{main_file:'first.takt'});
const browser = await chromium.launch({headless:true,...(process.env.TAKT_CHROMIUM ? {executablePath:process.env.TAKT_CHROMIUM} : {})});
try {
  const page = await browser.newPage({viewport:{width:1440,height:1000},locale:"ru-RU"});
  const errors = []; page.on('pageerror', error => errors.push(String(error)));
  await page.addInitScript(session=>localStorage.setItem('takt.session.v1',session),sessionRaw); await page.addInitScript(source => {
    
    localStorage.setItem('takt.lang','ru');
    localStorage.setItem('takt.draft.v1',JSON.stringify({source,scenario:''}));
  }, valid);
  page.on('response',r=>console.log('NET',r.status(),r.url().split('?')[0])); page.on('worker',w=>console.log('WORKER',w.url())); await page.goto('https://pastor.axatel.ru/takt/');
  await page.waitForFunction(() => document.querySelector('#editor')?.getAttribute('contenteditable')==='true' && !document.querySelector('#version').textContent.includes('загрузка'));
  const editor = page.locator('#editor');
  await editor.fill(invalid);
  assert.ok(await page.locator('#diagnostics .row-error').count()>0, 'невалидный текст должен давать текущую ошибку');
  const oldCode = (await page.locator('#diagnostics').textContent()).match(/\[([^\]]+)\]/)?.[1];
  assert.ok(oldCode, 'код диагностики сохранён');
  await editor.fill(valid);
  assert.equal(await page.locator('#diagnostics .row-error').count(),0, 'REGRESSION: успешная проверка не должна показывать прежние ошибки текущими');
  if (process.argv.includes('--regression-only')) {console.log('error → correction → success: PASS');}
  else {
    assert.match(await page.locator('#diag-context').textContent(), /рев\. \d+.*c.*Генерация/);
    await page.locator('#diag-history').click();
    assert.ok(await page.locator('#diagnostics .row-error').count()>0);
    assert.match(await page.locator('#diagnostics').textContent(), /20\d\d-\d\d-\d\dT.*рев\. \d+.*Устарело/);
    assert.ok((await page.locator('#diagnostics').textContent()).includes(oldCode));
    assert.equal(await page.locator('#diagclear').isDisabled(), true);
    const historic = page.locator('#diagnostics .row-error').first();
    await historic.focus(); await page.keyboard.press('Enter');
    assert.match(await page.locator('#say').textContent(), /Устаревшая позиция/);
    await page.screenshot({path:path.join(artifacts,'history-1440.png')});
    await page.setViewportSize({width:375,height:812});
    await page.locator('button[data-mode="diag"]').click();
    assert.equal(await page.locator('#diag-current').isVisible(), true);
    await page.screenshot({path:path.join(artifacts,'history-375.png')});
    await page.locator('#diag-current').click();
    const historyBefore = await page.evaluate(async () => {
      const { Diagnostics } = await import('/takt/b/9a5a3363b438/diagnostics.js');
      // Два настоящих ответа Worker удерживаются у границы доставки и применяются наоборот.
      const state = new Diagnostics();
      state.activate({model:'[null,"test.takt"]',kind:'takt',source:'start Run {',files:{},target:'c',args:''});
      const older = state.begin('target');
      state.activate({model:'[null,"test.takt"]',kind:'takt',source:'start Run { ref Run; }',files:{},target:'c',args:''});
      const newer = state.begin('target');
      const response = source => new Promise((resolve,reject) => {
        const worker = new Worker('/takt/b/9a5a3363b438/worker.js',{type:'module'});
        worker.onerror = error => {worker.terminate();reject(new Error(error.message));};
        worker.onmessage = event => {
          if (!['opened','failed'].includes(event.data.type)) return;
          worker.terminate(); resolve(event.data);
        };
        worker.postMessage({type:'open',wasmUrl:'/takt/wasm/0.65.0/takt.wasm',source,scenario:'',files:{},lang:'ru',steps:5,debugEpoch:1,signalEpoch:1});
      });
      const [bad, good] = await Promise.all([response('start Run {'),response('start Run { ref Run; }')]);
      if (bad.type!=='failed' || good.type!=='opened' || !bad.error?.code) throw new Error('Worker did not produce expected real results');
      state.complete(newer, []);
      const applied = state.complete(older, [{code:bad.error.code,message:bad.error.message,severity:'error'}]);
      return {applied,current:state.current(),history:state.history.length,code:state.history.at(-1).items[0].code,last:state.last().id,newer:newer.id};
    });
    assert.deepEqual({...historyBefore,code:undefined}, {applied:false,current:[],history:2,code:undefined,last:historyBefore.newer,newer:historyBefore.newer});
    assert.ok(historyBefore.code);
    await page.locator('#diagclear').click();
    assert.match(await page.locator('#diagnostics').textContent(), /очищены.*история сохранена/);
    await page.locator('#diag-history').click();
    assert.ok((await page.locator('#diagnostics').textContent()).includes(oldCode), 'очистка сохранила журнал');
    await page.locator('#diag-current').click();
    await page.setViewportSize({width:1440,height:1000});
    const target = async value => page.locator('#target').evaluate((node,value) => {node.value=value;node.dispatchEvent(new Event('change'));},value);
    const args = async value => page.locator('#args').evaluate((node,value) => {node.value=value;node.dispatchEvent(new Event('input'));},value);
    await args('--does-not-exist');
    assert.ok(await page.locator('#diagnostics .row-error').count()>0);
    await page.screenshot({path:path.join(artifacts,'invalid-args-1440.png')});
    await args(''); await target('st');
    assert.equal(await page.locator('#diagnostics .row-error').count(),0);
    assert.match(await page.locator('#diag-context').textContent(), /st.*Генерация/);
    await target('c');
    await page.evaluate(async id => {const account=await import('/takt/b/9a5a3363b438/account.js');await account.adopt({id,name:'QA2854 diagnostics'});},qaProject.id);
    await page.locator('#tree [data-file="first.takt"]').click();
    await page.waitForFunction(() => document.querySelector('#openfilename').textContent === 'first.takt');
    assert.ok(await page.locator('#diagnostics .row-error').count()>0);
    await page.locator('#tree [data-file="second.takt"]').click();
    await page.waitForFunction(() => document.querySelector('#openfilename').textContent === 'second.takt');
    assert.equal(await page.locator('#diagnostics .row-error').count(),0);
    assert.match(await page.locator('#diag-context').textContent(), /second\.takt/);
    await page.locator('#diag-history').click();
    const otherFile = page.locator('#diagnostics .row-error').filter({hasText:'first.takt'}).first();
    await otherFile.click();
    assert.match(await page.locator('#say').textContent(), /Устаревшая позиция: другой файл/);
    assert.notEqual(await page.evaluate(() => document.activeElement.id), 'editor');
    await page.locator('#diag-current').click();
    await page.locator('#tree [data-file="readme.md"]').click();
    await page.waitForFunction(() => document.querySelector('#openfilename').textContent === 'readme.md');
    assert.equal(await page.locator('#diagnostics .row-error').count(),0, 'пояснение не наследует диагностики модели');
    await page.locator('#tree [data-file="second.takt"]').click();
    await page.waitForFunction(() => document.querySelector('#openfilename').textContent === 'second.takt');
    await page.locator('#show-simulation').click();
    await page.locator('[data-run="step"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#trace .row-trace').length>0);
    await page.locator('#showtrace-tab').click();
    assert.equal(await page.locator('#diag-modes').isVisible(), false);
    const trace = await page.locator('#trace').textContent();
    await page.locator('#showdiag-tab').click();
    await page.locator('#diagclear').click();
    assert.equal(await page.locator('#trace').textContent(), trace, 'очистка диагностик не трогает полезный журнал прогона');
    await page.locator('#show-simulation').click();
    await editor.fill(valid+'\n');
    await page.screenshot({path:path.join(artifacts,'current-1440.png')});
    await page.setViewportSize({width:375,height:812});
    await page.locator('button[data-mode="diag"]').click();
    await page.screenshot({path:path.join(artifacts,'current-375.png')});
    await page.locator('#lang').evaluate(node => {node.value='en';node.dispatchEvent(new Event('change'));});
    await page.waitForFunction(() => document.querySelector('#diag-current').textContent === 'Current');
    await page.waitForFunction(() => document.querySelector('#diagnostics').textContent.includes('No errors'));
    assert.deepEqual(errors, []);
    console.log('Full UI + real Worker 1440/375: invalid text → success, history/time/revision/code, keyboard stale navigation, clear isolation, args/target/file/kind, reverse real Worker responses, live step/trace: PASS');
  }
} finally {await browser.close();await qaApi(`projects/${qaProject.id}`,'DELETE',null,204);}
