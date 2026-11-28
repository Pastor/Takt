// Локальная браузерная проверка настоящей разметки и модулей панели.
// TAKT_PLAYWRIGHT_PATH задаёт установленный playwright либо playwright-core.
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import path from "node:path";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.TAKT_PLAYWRIGHT_PATH || "playwright");
const root = fileURLToPath(new URL("../static/", import.meta.url));
const artifacts = process.env.TAKT_UI_ARTIFACTS || "/private/tmp/takt718-ui";
await mkdir(artifacts, { recursive: true });
const html = (await readFile(path.join(root, "index.html"), "utf8")).replace('<script type="module" src="boot.js"></script>', `<script type="module">
import { SignalPanel } from '/signal-panel.js';
import { Panels } from '/panels.js';
import { Settings } from '/scheme-settings.js';
import { Scheme } from '/scheme.js';
import * as shell from '/shell.js';
import { t, use } from '/i18n.js';
const dictionary=await (await fetch('/i18n/ru.json')).json();
use('ru',dictionary,dictionary);
const byId = id => document.getElementById(id);
const markup = ['panel-run','panel-view','panel-sheet','panel-io','panel-signals'].map(id=>[id,byId(id).outerHTML]);
document.body.innerHTML='<div id="scheme" class="scheme" style="position:relative;height:90vh;width:100%"><div class="tool-dock tool-dock-tl" data-dock="tl"></div><div class="tool-dock tool-dock-tr" data-dock="tr"></div><div class="tool-dock tool-dock-bl" data-dock="bl"></div><div class="tool-dock tool-dock-br" data-dock="br"></div></div>';
document.body.insertAdjacentHTML('beforeend', ${JSON.stringify((await readFile(path.join(root, 'index.html'), 'utf8')).match(/<div id="scheme-modal"[\s\S]*?<\/div>\s*<\/div>/)[0])});
const scheme=byId('scheme');
for(const [id,html] of markup) scheme.insertAdjacentHTML('beforeend',html);

const docks = Object.fromEntries([...document.querySelectorAll('[data-dock]')].map(n => [n.dataset.dock,n]));
window.panels = new Panels({scheme,panels:{run:byId('panel-run'),view:byId('panel-view'),sheet:byId('panel-sheet'),io:byId('panel-io'),signals:byId('panel-signals')},docks}, {storage:{getItem:()=>null,setItem:()=>{}}});
window.panel = new SignalPanel({root:byId('panel-signals'),area:scheme,inputs:byId('signals-inputs'),outputs:byId('signals-outputs'),variables:byId('signals-variables'),sort:byId('signals-sort'),empty:byId('signals-empty'),detail:byId('signals-detail')},{t,height:shell.signalHeight(localStorage),storage:localStorage});
window.signals = {inputs:Array.from({length:8},(_,i)=>({id:'in'+i,name:'sensor'+i,value:String(i%3===0?1:0)})),outputs:Array.from({length:8},(_,i)=>({id:'out'+i,name:'lamp'+i,value:String(i%4===0?1:0)})),variables:Array.from({length:60},(_,i)=>({id:'v'+i,name:'Counter['+i+']::value',value:String(i)}))};
window.update = (value) => { const before=structuredClone(window.signals); window.signals.variables[1].value=value; window.panel.receive({signalEpoch:window.panel.epoch,signals:window.signals,previousSignals:before}); };
window.panel.receive({signalEpoch:0,signals:window.signals});
window.panels.setOpen('signals',true);
window.panels.setOpen('io',true);
byId('signals-close').onclick=()=>window.panels.setOpen('signals',false);
window.pagePrefs = {signalHeight:shell.signalHeight(localStorage)};
const owner = { onPage(key,value) { if(key==='signalHeight'){pagePrefs.signalHeight=shell.normalizeSignalHeight(value);shell.remember(localStorage,shell.UI_KEYS.signalHeight,pagePrefs.signalHeight);panel.setHeight(pagePrefs.signalHeight);} } };
window.settings = new Settings({modal:byId('scheme-modal'),tabs:byId('scheme-tabs'),body:byId('scheme-settings'),save:byId('scheme-save'),cancel:byId('scheme-cancel')},{t,values:()=>({'page:signalHeight':pagePrefs.signalHeight}),onPick:(key,value)=>Scheme.prototype.pickSetting.call(owner,key,value)});
window.changeLanguage=async lang=>{const dict=await(await fetch('/i18n/'+lang+'.json')).json();use(lang,dict,dictionary);const {apply}=await import('/i18n.js');apply(document);panel.render();};
window.ready = true;
</script>`);
const server = createServer(async (request, response) => {
  try {
    const name = new URL(request.url, "http://localhost").pathname;
    if (name === "/") { response.setHeader("Content-Type", "text/html"); response.end(html); return; }
    const local = path.resolve(root, `.${decodeURIComponent(name)}`);
    if (!local.startsWith(root)) { response.writeHead(403).end(); return; }
    response.setHeader("Content-Type", name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" : "application/octet-stream");
    response.end(await readFile(local));
  } catch { response.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({headless:true, ...(process.env.TAKT_CHROMIUM ? {executablePath:process.env.TAKT_CHROMIUM} : {})});
try {
  const page = await browser.newPage({viewport:{width:1440,height:1000}});
  const errors = [];
  page.on('pageerror', error=>errors.push(String(error)));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(()=>window.ready);
  const block=page.locator('#signals-variables button').nth(1);
  await block.hover();
  await page.evaluate(()=>update('2'));
  assert.match(await page.locator('#signals-detail').textContent(),/Counter\[1\]::value = 2/);
  await block.focus();
  await page.evaluate(()=>update('3'));
  assert.equal(await page.locator(':focus').getAttribute('data-signal-id'),'v1');
  assert.match(await page.locator('#signals-detail').textContent(),/= 3/);
  await block.click();
  await page.evaluate(()=>update('4'));
  assert.match(await page.locator('#signals-detail').textContent(),/= 4/);
  assert.equal(await page.locator('[data-changed="true"]').count(),1);
  await page.locator('#signals-sort').click();
  assert.equal(await page.locator('#signals-variables button').first().getAttribute('data-signal-id'),'v1');
  await page.locator('#signals-sort').click();
  assert.equal(await page.locator('#signals-variables button').first().getAttribute('data-signal-id'),'v0');
  // Скрытие меняет только видимость: снимки, сортировка, выбранный ID и эпоха живут дальше.
  const toggles=page.locator('[data-signal-column]');
  const initialEpoch=await page.evaluate(()=>panel.epoch);
  await page.locator('#signals-sort').click();
  await page.locator('[data-signal-column="variables"]').click();
  await page.evaluate(()=>{update('6');update('7');});
  assert.equal(await page.locator('#signals-variables').isVisible(),false);
  await page.locator('[data-signal-column="variables"]').focus();
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#signals-variables button').first().getAttribute('data-signal-id'),'v1');
  assert.equal(await page.locator('#signals-variables button').first().getAttribute('data-changed'),'true');
  assert.match(await page.locator('#signals-detail').textContent(),/= 7/);
  assert.equal(await page.evaluate(()=>panel.selected),'variables:v1');
  assert.equal(await page.evaluate(()=>panel.epoch),initialEpoch);
  await page.locator('#signals-sort').click();
  for(const toggle of await toggles.all()) await toggle.click();
  assert.equal(await page.locator('.signal-columns').isVisible(),false);
  assert.equal(await toggles.count(),3);
  assert.equal(await page.locator('[data-signal-column]:visible').count(),3);
  const note=await page.locator('.signal-all-hidden').boundingBox();
  const panelBox=await page.locator('#panel-signals').boundingBox();
  assert.ok(note.x>=panelBox.x&&note.x+note.width<=panelBox.x+panelBox.width);
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await page.screenshot({path:path.join(artifacts,'all-hidden.png'),animations:'disabled'});
  await page.reload();await page.waitForFunction(()=>window.ready);
  assert.equal(await page.locator('[data-signal-column][aria-pressed="false"]').count(),3);
  for(const toggle of await toggles.all()) await toggle.click();
  // Настройка использует настоящий диалог, page-pref обработчик Scheme и память браузера.
  const beforeIds=await page.locator('.signal-block').evaluateAll(ns=>ns.map(n=>n.dataset.signalId));
  await page.evaluate(()=>{settings.tab='panels';settings.open();});
  for(const height of [8,24,32,16]) {
    await page.locator('#scheme-settings [role="radiogroup"]').first().getByRole('radio',{name:height+' px',exact:true}).click();
    assert.equal(await page.locator('.signal-block').first().evaluate(n=>n.offsetHeight),height);
    assert.equal(await page.evaluate(()=>localStorage.getItem('takt.ui.signalHeight')),String(height));
    assert.deepEqual(await page.locator('.signal-block').evaluateAll(ns=>ns.map(n=>n.dataset.signalId)),beforeIds);
  }
  await page.screenshot({path:path.join(artifacts,'settings.png'),animations:'disabled'});
  await page.locator('#scheme-cancel').click();
  assert.equal(await page.evaluate(()=>localStorage.getItem('takt.ui.signalHeight')),'16');
  await page.reload();await page.waitForFunction(()=>window.ready);
  assert.equal(await page.locator('.signal-block').first().evaluate(n=>n.offsetHeight),16);
  await page.evaluate(()=>changeLanguage('en'));
  assert.equal(await page.locator('#signals-sort svg').count(),1);
  assert.equal(await page.locator('#signals-sort').getAttribute('aria-label'),'Changed first');
  assert.equal(await page.locator('[data-signal-column="inputs"]').getAttribute('aria-label'),'Hide inputs');
  await page.evaluate(()=>changeLanguage('ru'));
  const assertGeometry=async()=>{
    for(const node of await page.locator('#signals-sort,[data-signal-column]').all()) {
      const rect=await node.boundingBox();assert.deepEqual([rect.width,rect.height],[32,32]);
      assert.equal(await node.locator('svg').evaluate(n=>n.getBoundingClientRect().width),24);
    }
    assert.deepEqual(await page.locator('.signal-columns>section').evaluateAll(ns=>ns.map(n=>n.offsetWidth)),[32,32,32]);
  };
  await page.locator('#panel-signals').evaluate(n=>n.style.width='1px');
  assert.ok((await page.locator('#panel-signals').boundingBox()).width>=168);
  await assertGeometry();
  await page.locator('#panel-signals').evaluate(n=>n.style.width='');
  const dimensions=await page.locator('.signal-block').evaluateAll(nodes=>nodes.map(n=>[n.offsetWidth,n.offsetHeight]));
  assert.equal(new Set(dimensions.map(x=>x.join(','))).size,1);
  const scroller=page.locator('.signal-columns');
  assert.equal(await scroller.evaluate(n=>getComputedStyle(n).scrollbarWidth),'none');
  assert.ok(await scroller.evaluate(n=>n.scrollHeight>n.clientHeight));
  await scroller.evaluate(n=>{n.scrollTop=100;});
  assert.ok(await scroller.evaluate(n=>n.scrollTop)>0);
  const scrollBefore = await scroller.evaluate(n=>n.scrollTop);
  await page.evaluate(()=>panel.setSnapshot(signals,signals));
  assert.equal(await scroller.evaluate(n=>n.scrollTop),scrollBefore);
  await scroller.evaluate(n=>{n.scrollTop=0;});
  await page.evaluate(()=>update('5'));
  await page.screenshot({path:path.join(artifacts,'desktop.png')});
  const light=await page.locator('.signal-block').first().evaluate(n=>getComputedStyle(n).backgroundColor);
  await page.evaluate(()=>document.documentElement.dataset.theme='dark');
  await page.waitForFunction(light=>getComputedStyle(document.querySelector('.signal-block')).backgroundColor!==light,light);
  await assertGeometry();
  await page.screenshot({path:path.join(artifacts,'dark.png')});
  await page.evaluate(()=>document.documentElement.dataset.theme='light');
  const sizeBefore = await page.locator('#panel-signals').boundingBox();
  await page.mouse.move(sizeBefore.x+sizeBefore.width-3,sizeBefore.y+sizeBefore.height-3);
  await page.mouse.down(); await page.mouse.move(sizeBefore.x+sizeBefore.width+30,sizeBefore.y+sizeBefore.height+30,{steps:6}); await page.mouse.up();
  const sizeAfter = await page.locator('#panel-signals').boundingBox();
  assert.ok(sizeAfter.width>sizeBefore.width && sizeAfter.height>sizeBefore.height);
  // Запоздавшие opened/lines после редактирования и переключения модели не возвращают старые блоки.
  for(const key of ['edited-source','another-file']) {
    assert.equal(await page.evaluate(key=>{const old=panel.epoch;panel.invalidate(key);return panel.receive({signalEpoch:old,signals});},key),false);
    assert.equal(await page.locator('.signal-block').count(),0);
    await page.evaluate(()=>panel.receive({signalEpoch:panel.epoch,signals}));
  }
  await page.evaluate(()=>{panel.invalidate();});
  assert.equal(await page.locator('.signal-block').count(),0);
  await page.evaluate(()=>panel.receive({signalEpoch:panel.epoch,signals}));
  assert.equal(await page.locator('[data-changed="true"]').count(),0);
  const grip=page.locator('#panel-signals .tool-grip');
  const from=await grip.boundingBox();
  const to=await page.locator('[data-dock="bl"]').boundingBox();
  await page.mouse.move(from.x+from.width/2,from.y+from.height/2); await page.mouse.down();
  await page.mouse.move(to.x+to.width/2,to.y+to.height/2,{steps:8}); await page.mouse.up();
  assert.equal(await page.locator('#panel-signals').evaluate(n=>n.parentElement.dataset.dock),'bl');
  await page.locator('#signals-close').click();
  assert.equal(await page.locator('#panel-signals').isVisible(),false);
  await page.evaluate(()=>{panels.state.signals.dock='tr';panels.setOpen('signals',true);});
  await page.setViewportSize({width:375,height:812});
  await assertGeometry();
  await page.screenshot({path:path.join(artifacts,'narrow.png')});
  const boxes=await Promise.all(['#panel-signals','#panel-io'].map(s=>page.locator(s).boundingBox()));
  assert.ok(boxes.every(b=>b&&b.width>0&&b.x>=0&&b.x+b.width<=375));
  assert.ok(boxes[0].x+boxes[0].width<=boxes[1].x+1 || boxes[1].x+boxes[1].width<=boxes[0].x+1 || boxes[0].y+boxes[0].height<=boxes[1].y+1 || boxes[1].y+boxes[1].height<=boxes[0].y+1);
  await page.evaluate(()=>{document.getElementById('scheme').style.flex='none';document.getElementById('scheme').style.height='200px';document.getElementById('scheme').style.minHeight='0';});
  await page.waitForFunction(()=>parseFloat(document.getElementById('panel-signals').style.maxHeight)<=146,{},{timeout:3000});

  await page.locator('#panel-signals').scrollIntoViewIfNeeded();
  const short = await page.locator('#panel-signals').boundingBox();
  const area = await page.locator('#scheme').boundingBox();
  assert.ok(short.y+short.height<=area.y+area.height+1);
  await page.screenshot({path:path.join(artifacts,'short-canvas.png')});
  // Очень низкий холст: док прокручивается до каждой кнопки возврата столбца.
  await page.evaluate(()=>{panels.setOpen('io',false);document.getElementById('scheme').style.height='100px';});
  for(const toggle of await toggles.all()) await toggle.click();
  for(const toggle of await toggles.all()) {
    await toggle.scrollIntoViewIfNeeded();await toggle.click();
    const rect=await toggle.boundingBox(), area=await page.locator('#scheme').boundingBox();
    assert.ok(rect.y>=area.y&&rect.y+rect.height<=area.y+area.height+1);
  }
  assert.equal(await page.locator('[data-signal-column][aria-pressed="true"]').count(),3);
  await assertGeometry();
  await page.screenshot({path:path.join(artifacts,'very-short-canvas.png')});
  assert.deepEqual(errors,[]);
  console.log(`PASS: delta, sort, hover/focus/click updates, epochs, scroll, drag, hide, desktop/narrow; screenshots ${artifacts}`);
} finally { await browser.close();server.close(); }
