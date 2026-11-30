// Настоящие страница, Worker и WASM; локальная учётка, без обращения к стенду.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(fileURLToPath(new URL('../static/',import.meta.url)));
const artifacts = process.env.TAKT_UI_ARTIFACTS || '/tmp/takt742-ui';
await mkdir(artifacts,{recursive:true});
const wasm = process.argv[2]; assert.ok(wasm,'нужен свежий WASM');
const source = `var n: u16 := 0;
always { n := n + 1; }
start A { ref C: n = 0; ref B: n >= 1; ref C: n >= 1; }
state B { ref A; }
state C;`;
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
const browser = await chromium.launch({headless:true,...(process.env.TAKT_CHROMIUM?{executablePath:process.env.TAKT_CHROMIUM}:{})});
try {
 const page = await browser.newPage({viewport:{width:1440,height:1000}});
 const errors=[]; page.on('pageerror',e=>errors.push(String(e)));
 await page.addInitScript(({source})=>{
  localStorage.setItem('takt.session.v1',JSON.stringify({access:'local',refresh:'local',login:'local-test',role:'user'}));
  localStorage.setItem('takt.lang','ru');
  localStorage.setItem('takt.rows.legend','0.9');
  localStorage.setItem('takt.draft.v1',JSON.stringify({source,scenario:''}));
 },{source});
 await page.goto(`http://127.0.0.1:${server.address().port}/`);
 await page.waitForFunction(()=>document.querySelector('#editor')?.getAttribute('contenteditable')==='true' && !document.querySelector('#version').textContent.includes('загрузка'));
 await page.locator('#show-simulation').click();
 const step=page.locator('[data-run="step"]');
 await step.click();
 await page.waitForFunction(()=>document.querySelectorAll('#debug-stop [data-debug="signal"] option').length>1);
 await page.locator('#simio').click();
 await page.locator('#debug-stop summary').click();
 const widget = page.locator('#debug-stop');
 await widget.locator('[data-debug="state"]').selectOption('B');
 const signal = await widget.locator('[data-debug="signal"] option').nth(1).getAttribute('value');
 await widget.locator('[data-debug="signal"]').selectOption(signal);
 await widget.locator('[data-debug="op"]').selectOption('>=');
 await widget.locator('[data-debug="literal"]').fill('bad');
 await widget.locator('[data-debug="arm"]').click();
 assert.match(await widget.locator('[data-debug="status"]').textContent(),/Некорректное/);
 await widget.locator('[data-debug="literal"]').fill('5');
 await widget.locator('[data-debug="arm"]').click();
 assert.match(await widget.locator('[data-debug="status"]').textContent(),/включён/);
 await page.locator('#budget').fill('1000');
 await page.locator('#tickdelay').fill('0');
 // Панель закрывается, но точка остаётся активной; прогон работает настоящим Worker.
 await page.locator('#simio').click();
 await page.locator('[data-run="run"]').click();
 await page.waitForFunction(()=>document.querySelector('#trace').textContent.includes('Условный останов после такта 5'));
 assert.equal(await page.locator('#trace .row-trace').count(),5,'порция не перескакивает редкое совпадение');
 await page.mouse.move(1200,900);
 await page.screenshot({path:path.join(artifacts,'desktop-scheme.png')});
 await page.locator('#simio').click();
 assert.match(await widget.locator('[data-debug="explanation"]').textContent(),/n = 5/);
 assert.equal((await widget.locator('[data-debug="explanation"]').textContent()).match(/Первый истинный/g)?.length,1);
 assert.ok(await page.locator('.edge-group.fired').count()>0,'выбранный переход подсвечен');
 await page.locator('#panel-io').evaluate(n=>{n.scrollTop=0;});
 await page.mouse.move(1200,900);
 await page.screenshot({path:path.join(artifacts,'desktop.png')});
 await page.setViewportSize({width:375,height:812});
 await page.locator('#panel-io').evaluate(n=>{n.scrollTop=0;});
 await page.screenshot({path:path.join(artifacts,'narrow.png')});
 await widget.locator('[data-debug="explanation"]').scrollIntoViewIfNeeded();
 await page.screenshot({path:path.join(artifacts,'narrow-explanation.png')});
 const box=await widget.boundingBox(); assert.ok(box && box.width<=375,'панель умещается');
 // История показывает сохранённые guard, а Worker продолжает живую сессию.
 await page.locator('#history-tick').selectOption('1');
 assert.match(await widget.locator('[data-debug="explanation"]').textContent(),/n = 1/);
 await page.locator('#simio').click();
 await step.click();
 await page.waitForFunction(()=>document.querySelectorAll('#trace .row-trace').length===6);
 assert.equal(await page.locator('#history-tick').inputValue(),'1');
 assert.match(await widget.locator('[data-debug="explanation"]').textContent(),/n = 1/,'новый такт не подменяет выбранный исторический guard');
 await page.locator('#history-live').click();
 assert.equal(await page.locator('#history-live').isDisabled(),true);
 await page.locator('[data-run="run"]').click();
 await page.waitForFunction(()=>document.querySelector('#trace').textContent.includes('Условный останов после такта 7'));
 // Несовпадающая точка не обрывает auto-run и не меняет канонические строки.
 await page.locator('#simio').click();
 await widget.locator('[data-debug="state"]').selectOption('C');
 await widget.locator('[data-debug="signal"]').selectOption('');
 await widget.locator('[data-debug="arm"]').click();
 await page.locator('#simio').click();
 await page.locator('#budget').fill('10');
 await page.locator('[data-run="run"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#trace .row-trace').length===10 && !document.querySelector('[data-run="run"]').disabled);
 const observed=await page.locator('#trace .row-trace .row-text').allTextContents();
 await page.locator('[data-run="reset"]').click();
 await page.locator('#simio').click();
 await widget.locator('[data-debug="clear"]').click();
 await page.locator('#simio').click();
 await page.locator('[data-run="run"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#trace .row-trace').length===10 && !document.querySelector('[data-run="run"]').disabled);
 assert.deepEqual(await page.locator('#trace .row-trace .row-text').allTextContents(),observed,'наблюдение сохраняет живую трассу');
 await page.locator('#show-simulation').click();
 await page.locator('#editor').fill(source+'\n');
 await page.waitForFunction(()=>document.querySelector('#debug-stop [data-debug="status"]').textContent.includes('Модель изменена'));
 assert.deepEqual(errors,[]);
 console.log('Реальный UI 1440/375: bad condition, auto-run tick5/7, guard values, highlight, step/resume, unmatched trace equality, saved guard history/live isolation, invalidation: PASS');
} finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
