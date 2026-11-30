// TAKT-740: полный собранный клиент, настоящий WASM/Worker, локальные данные.
// Сервер учётных записей не участвует: сеанс здесь синтетическая локальная fixture.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || 'playwright');
const root = path.resolve(process.argv[2]);
const artifacts = path.resolve(process.env.TAKT_UI_ARTIFACTS || '/tmp/takt-740-ui');
const source = await readFile(fileURLToPath(new URL('../../takt-wasm/tests/fixtures/execution-order.takt', import.meta.url)), 'utf8');
const nestedSource = await readFile(fileURLToPath(new URL('../../takt-wasm/tests/fixtures/execution-nested.takt', import.meta.url)), 'utf8');
await mkdir(artifacts,{recursive:true});
const server = createServer(async(req,res)=>{
  try {
    const pathname = new URL(req.url,'http://localhost').pathname;
    if (pathname.startsWith('/api/')) {
      res.setHeader('Content-Type','application/json');
      res.end(JSON.stringify(pathname.endsWith('/me') ? {login:'local-fixture',role:'user',has_password:true,used_bytes:0,quota_bytes:1000000} : [])); return;
    }
    const local = path.resolve(root, `.${decodeURIComponent(pathname === '/' ? '/index.html' : pathname)}`);
    if (!local.startsWith(root + path.sep)) {res.writeHead(403).end();return;}
    const mime = {'.html':'text/html','.css':'text/css','.js':'text/javascript','.json':'application/json','.wasm':'application/wasm','.svg':'image/svg+xml'}[path.extname(local)] || 'application/octet-stream';
    res.setHeader('Content-Type',mime);res.end(await readFile(local));
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser = await chromium.launch({headless:true,...(process.env.TAKT_CHROMIUM ? {executablePath:process.env.TAKT_CHROMIUM} : {})});
try {
 const context = await browser.newContext({viewport:{width:1440,height:1000},locale:'ru-RU'});
 await context.addInitScript(({source})=>{
   localStorage.setItem('takt.lang','ru');
   localStorage.setItem('takt.session.v1',JSON.stringify({access:'local-fixture',refresh:'local-fixture',login:'local-fixture',role:'user'}));
   localStorage.setItem('takt.draft.v1',JSON.stringify({source,target:'c',scenario:'[]'}));
   localStorage.setItem('takt.ui.treeShown','0');
   localStorage.setItem('takt.ui.diagnostics','0');
 },{source});
 const page = await context.newPage(); const errors=[];
 page.on('pageerror',error=>errors.push(String(error)));
 await page.goto(`http://127.0.0.1:${server.address().port}/`);
 await page.waitForFunction(()=>document.querySelector('#editor')?.textContent.includes('shared') && !document.querySelector('#version')?.textContent.includes('загрузка'));
 await page.locator('#show-simulation').click();
 await page.locator('#sheet .node[data-name="Main"]').dblclick();
 const analysis = page.locator('.execution');
 await analysis.waitFor({state:'visible'});
 assert.match(await analysis.textContent(),/Main\[1\]:A/);
 assert.match(await analysis.textContent(),/Main\[2\]:B/);
 assert.match(await analysis.textContent(),/уже записанное/);
 assert.match(await analysis.textContent(),/наблюдение состояния A/);
 assert.equal(await analysis.locator('tbody tr').count(),2);
 assert.equal(await analysis.locator('.execution-unknown').count(),0);
 await page.mouse.move(0,0);
 await page.screenshot({path:path.join(artifacts,'desktop.png'),fullPage:true,animations:"disabled"});
 // Настоящий шаг Worker, с подсветкой обоих экземпляров в текущем листе.
 await page.locator('[data-run="step"]').click();
 await page.waitForFunction(()=>document.querySelector('#sheet .node.running') && document.querySelector('#trace').textContent.includes('seen=1'));
 await page.locator('[data-run="step"]').click();
 await page.waitForFunction(()=>document.querySelector('#sheet').textContent.includes('Noticed'));
 const desktopText = await analysis.textContent();
 await page.setViewportSize({width:375,height:900});
 await page.waitForFunction(()=>document.querySelector(".execution")?.getBoundingClientRect().width <= 375);
 await page.locator("[data-act=fit]").click();
 await page.locator("#legend").evaluate(node=>{node.scrollTop=0;});
 const bounds = await analysis.boundingBox();
 assert.ok(bounds.width <= 375,JSON.stringify(bounds));
 assert.equal(await analysis.textContent(),desktopText);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),true);
 assert.equal(await page.locator('.execution th[scope="col"]').count(),3);
 await page.mouse.move(0,0);
 await page.mouse.move(0,0);
 await page.screenshot({path:path.join(artifacts,'narrow.png'),fullPage:true,animations:"disabled"});
 await page.emulateMedia({colorScheme:'dark'});
 await page.mouse.move(0,0);
 await page.screenshot({path:path.join(artifacts,'narrow-dark.png'),fullPage:true,animations:"disabled"});
 await page.setViewportSize({width:1440,height:1000});
 await page.emulateMedia({colorScheme:'light'});
 async function changeSource(next) {
   if (await page.locator('#show-simulation').getAttribute('aria-pressed') === 'true') await page.locator('#show-simulation').click();
   await page.locator('#editor').fill(next);
   await page.locator('#show-simulation').click();
 }
 await changeSource(source.replace('Main = A | B', 'Main = B | A'));
 await page.waitForFunction(()=>document.querySelector('.execution tbody tr code')?.textContent === 'Main[1]:B');
 assert.match(await analysis.textContent(),/чтение предшествует/);
 await page.locator('[data-run="step"]').click();
 await page.waitForFunction(()=>document.querySelector('#trace').textContent.includes('seen=0'));
 assert.match(await page.locator('#sheet').textContent(),/Waiting/);
 await page.mouse.move(0,0);
 await page.screenshot({path:path.join(artifacts,'reverse.png'),fullPage:true,animations:"disabled"});
 await changeSource('model Leaf { start Run { ref Run; } } model Batch = Leaf | Leaf {} start Main = Batch;');
 await page.locator('#sheet .node[data-name=Main]').dblclick();
 await page.waitForFunction(()=>document.querySelector('.execution tbody tr code')?.textContent === 'Main[1]:Batch/Implement[1]:Leaf');
 assert.equal(await analysis.locator('tbody tr').count(),2);
 await page.locator('[data-run="step"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#sheet .node.running').length === 2);
 await page.mouse.move(0,0);
 await page.screenshot({path:path.join(artifacts,'model-composition.png'),fullPage:true,animations:"disabled"});
 await changeSource(nestedSource);
 await page.locator('#sheet .node[data-name=Main]').dblclick();
 await page.waitForFunction(()=>document.querySelector('.execution')?.textContent.includes('Main[2]:Batch/Inner[4]:R'));
 assert.equal(await analysis.locator('tbody tr').count(),10);
 await page.locator('#sheet .node[data-name="Batch#1"]').dblclick();
 await page.locator('#sheet .node[data-name=Inner]').dblclick();
 assert.equal(await analysis.locator('tbody tr').count(),4);
 assert.match(await analysis.textContent(),/Main\[1\]:Batch\/Inner\[4\]:R/);
 await page.locator('[data-run="step"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('#sheet .node.running').length === 3);
 await page.mouse.move(0,0);
 await page.screenshot({path:path.join(artifacts,'nested.png'),fullPage:true,animations:"disabled"});
 await page.locator('#crumbs button.crumb').first().click();
 await changeSource('var shared: u8 := 0; extern fn opaque() -> u8; model A { start Run { always { assembly "c" { shared := opaque(); } } ref Run; } } model B { start Run { ref Run: shared = 1; } } start Main = A | B;');
 await page.locator('#sheet .node[data-name=Main]').dblclick();
 await page.waitForFunction(()=>document.querySelector('.execution')?.textContent.includes('внешняя функция opaque'));
 assert.equal(await analysis.locator('.execution-unknown').count(),2);
 assert.match(await analysis.textContent(),/вставка assembly/);
 assert.match(await analysis.textContent(),/чтение \/::shared/);
 await page.mouse.move(0,0);
 await page.screenshot({path:path.join(artifacts,'unknown.png'),fullPage:true,animations:"disabled"});
 assert.deepEqual(errors,[]);
 console.log('TAKT-740: full client / WASM / Worker / 1440 / 375 / dark / semantic table — PASS');
} finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
