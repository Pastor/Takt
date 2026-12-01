// Настоящие storage-event в двух вкладках, собственный локальный UI/API.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir, writeFile} from 'node:fs/promises';
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.TAKT_PLAYWRIGHT_PATH || '/Users/pastor/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base = process.env.TAKT_UI_URL || 'http://127.0.0.1:58777/';
assert.equal(new URL(base).hostname, '127.0.0.1', 'only own loopback backend');
const artifacts = process.env.TAKT_UI_ARTIFACTS || new URL('../../target/ui-artifacts/takt-777/', import.meta.url).pathname;
await mkdir(artifacts, {recursive:true});
const browser = await chromium.launch({headless:true, executablePath:process.env.TAKT_CHROMIUM || '/Users/pastor/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell'});
const context = await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
const a = await context.newPage(), b = await context.newPage();
const errors = [], observations = [];
for (const page of [a,b]) page.on('pageerror', error => errors.push(error.message));
const suffix = Date.now().toString(36), names = [`session_${suffix}_a`,`session_${suffix}_b`];
const password = `local-${suffix}-only`;
const ready = page => page.waitForFunction(() => document.querySelector('#editor')?.contentEditable === 'true');
async function enter(page, name, register = false) {
  await page.locator('#session').click();
  await page.locator('#login').fill(name); await page.locator('#password').fill(password);
  await page.locator(register ? '#signup' : '#signin').click();
  await page.waitForFunction(name => document.querySelector('#whoami-bar').textContent === name && document.querySelector('#signin-modal').hidden, name);
}
async function identity(page, login) {
  await page.waitForFunction(login => document.querySelector('#whoami-bar').textContent === (login || '') && document.body.dataset.auth === (login ? 'in':'out'), login, {timeout:5000});
  assert.equal(await page.locator('#save').isVisible(),false);
  assert.equal(await page.locator('#openfilename').textContent(),'');
  assert.equal(await page.locator('#tree [data-file]').count(),0);
  const actual=await page.evaluate(async()=>{
    const url=new URL('./api.js',[...document.scripts].find(x=>x.src.endsWith('/boot.js')).src);
    const api=await import(url.href), account=await import(new URL('./account.js',url).href);
    return {login:api.who()?.login??null,project:account.projectId(),canWrite:account.canWrite()};
  });
  assert.deepEqual(actual,{login:login||null,project:null,canWrite:false});
}
async function palette(page, value) {
  await page.evaluate(async value => {
    const url = new URL('./api.js', [...document.scripts].find(x=>x.src.endsWith('/boot.js')).src);
    await (await import(url.href)).saveSyntaxPalette(value);
  }, value);
}
async function openProject(page) {
  await page.locator('#newproject').click(); await page.locator('#newname').fill(`Own_${suffix}`);
  await page.locator('#fromsample').check(); await page.locator('#createproject').click();
  await page.waitForFunction(() => !document.querySelector('#save').hidden && document.querySelector('#editor').textContent.length > 0);
}
try {
  await a.goto(base); await ready(a); await enter(a,names[0],true); await palette(a,'a');
  await openProject(a);
  const project = await a.evaluate(async()=>{
    const url = new URL('./account.js',[...document.scripts].find(x=>x.src.endsWith('/boot.js')).src);
    return (await import(url.href)).projectId();
  });
  await a.locator('#editor').fill('start UnsavedA {}');
  await b.goto(base); await ready(b);
  await b.evaluate(() => { window.sessionEvents=[]; addEventListener('storage',event=>{if(event.key === 'takt.session.v1'||event.key===null)window.sessionEvents.push({key:event.key,trusted:event.isTrusted});}); });
  await a.evaluate(() => { window.sessionEvents=[]; addEventListener('storage',event=>{if(event.key === 'takt.session.v1'||event.key===null)window.sessionEvents.push({key:event.key,trusted:event.isTrusted});}); });
  await a.locator('#editor').fill('start UnsavedA {}');
  await b.locator('#session').click();
  await b.waitForFunction(() => document.body.dataset.auth==='out');
  if (process.env.TAKT_SESSION_RED === '1') {
    await enter(b,names[1],true);
    await a.waitForFunction(name=>JSON.parse(localStorage.getItem('takt.session.v1')).login===name,names[1]);
    const observed = await a.evaluate(()=>({apiLogin:JSON.parse(localStorage.getItem('takt.session.v1')).login,uiLogin:document.querySelector('#whoami-bar').textContent,auth:document.body.dataset.auth,project:document.querySelector('#openfile').textContent,saveVisible:!document.querySelector('#save').hidden,events:window.sessionEvents}));
    await writeFile(`${artifacts}/red.json`,JSON.stringify(observed,null,2));
    await a.screenshot({path:`${artifacts}/red-1440.png`});
    assert.equal(observed.uiLogin,names[1],'UI identity must follow real storage-event');
  }
  await identity(a,null);
  await enter(b,names[1],true); await identity(a,names[1]);
  assert.equal(await a.locator('#editor').textContent(),'','A source must not appear in B');
  const draft = await a.evaluate(project=>Object.values(JSON.parse(localStorage.getItem('takt.draft.v2')||'{}')).find(x=>x.project===project && x.source==='start UnsavedA {}'),project);
  assert.ok(draft,'unsaved A source survives in original file draft');
  const events=await a.evaluate(()=>window.sessionEvents);
  assert.ok(events.length>=2 && events.every(event=>event.trusted),'real trusted storage events reached the first tab');
  observations.push({case:'trusted native storage events',events,ok:true});
  await palette(b,'b'); await a.reload(); await ready(a);
  await a.waitForFunction(()=>document.documentElement.dataset.syntaxPalette==='b');
  await identity(a,names[1]);
  for (const width of [1440,375]) {
    await a.setViewportSize({width,height:width===375?812:900});
    assert.equal(await a.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    await a.screenshot({path:`${artifacts}/green-${width}.png`});
  }
  console.log('cross-tab switch/reload passed');
  observations.push({case:'cross-tab logout/login, draft isolation, B palette and reload',ok:true});
  await b.locator('#session').click(); await identity(a,null);
  await enter(b,names[0]); await identity(a,names[0]);
  await a.setViewportSize({width:1440,height:900});
  // Explicit opening by A uses the existing draft/conflict recovery.
  await a.locator(`#projects [data-project="${project}"]`).click();
  await a.locator("#openproject").click();
  await a.waitForFunction(()=>document.querySelector('#editor').textContent==='start UnsavedA {}');
  assert.equal(await a.locator('#conflict').isVisible(),true);
  await a.waitForFunction(()=>document.documentElement.dataset.syntaxPalette==='a');
  console.log('draft recovery passed');
  observations.push({case:'login A, explicit draft recovery',ok:true});
  await a.screenshot({path:`${artifacts}/recovered-1440.png`});
  // A real 401 and refresh_token exchange; invalid access stays only in memory.
  const renewed = b.waitForResponse(response=>response.url().endsWith('/api/token') && response.request().method()==='POST');
  await b.evaluate(async()=>{
    const url=new URL('./api.js',[...document.scripts].find(x=>x.src.endsWith('/boot.js')).src);
    const api=await import(url.href), saved=JSON.parse(localStorage.getItem('takt.session.v1'));
    let first=true;
    const storage={getItem:key=>{if(first){first=false;return JSON.stringify({...saved,access:'invalid-local-refresh-probe'});}return localStorage.getItem(key);},setItem:(key,value)=>localStorage.setItem(key,value),removeItem:key=>localStorage.removeItem(key)};
    api.configure({root:'/',storage});
    await api.refreshMe();
    api.configure({root:'/',storage:localStorage});
  });
  assert.equal((await renewed).status(),200);
  await a.waitForFunction(()=>document.querySelector('#editor').textContent==='start UnsavedA {}' && document.documentElement.dataset.syntaxPalette==='a');
  assert.equal(await a.locator('#whoami-bar').textContent(),names[0]);
  assert.equal(await a.locator('#save').isVisible(),true,'same account renewal preserves project');
  console.log('real refresh passed');
  observations.push({case:'real 401/refresh preserves same-account project and palette',ok:true});
  // Hold actual backend responses, then change the identity before delivering them.
  await a.locator('#conflict-cancel').click();
  const held=[], sent=[]; let release, released=false, active=0;
  const barrier=new Promise(resolve=>{release=resolve;});
  const intercept=async route=>{
    if (released) return route.continue();
    active += 1;
    const response=await route.fetch();
    held.push({path:new URL(route.request().url()).pathname,method:route.request().method(),status:response.status()});
    await barrier; await route.fulfill({response});
    active -= 1;
  };
  await a.route('**/api/projects**',intercept);
  a.on('request',request=>{if(new URL(request.url()).pathname.startsWith('/api/projects'))sent.push(request.method());});
  // List, project load and model write all start with A's real session.
  await a.evaluate(()=>{document.querySelector('#whoami-bar').click();document.querySelector('#save').click();document.querySelector('#projects [data-project]')?.dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));});
  // The list is hidden by an open project, but its existing rows remain available to the UI listener.
  const deadline=Date.now()+10000;
  while(held.length<3 && Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(held.length,3,'actual list/project/write responses reached hold point');
  await b.locator('#session').click(); await identity(a,null);
  await enter(b,names[1]); await identity(a,names[1]);
  const before=sent.length; released=true; release();
  const releasedAt=Date.now();
  while(active && Date.now()-releasedAt<10000)await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(active,0,"all held responses delivered");
  await a.unroute('**/api/projects**',intercept);
  // Wait for each old request to finish through the API; no continuation may restore A.
  await a.waitForLoadState('networkidle');
  await identity(a,names[1]);
  assert.equal(await a.locator('#editor').textContent(),'');
  assert.equal(sent.slice(before).filter(method=>method==='PUT'||method==='PATCH'||method==='POST').length,0,'old save never queues a B write');
  observations.push({case:'late list/project/save responses cannot restore A or queue B writes',held,ok:true});
  await b.evaluate(()=>localStorage.clear()); await identity(a,null);
  await b.reload(); await ready(b);
  await enter(b,names[1]); await identity(a,names[1]);
  observations.push({case:'clear storage follows logout in neighbour',ok:true});
  assert.deepEqual(errors,[]);
  await writeFile(`${artifacts}/browser-check.json`,JSON.stringify({observations,errors},null,2));
  console.log(JSON.stringify({passed:observations.length,errors:errors.length}));
} catch(error) { await a.screenshot({path:`${artifacts}/failure.png`}); console.error('failed stage', await a.locator('body').getAttribute('data-auth'), await a.locator('#whoami-bar').textContent()); throw error; } finally { await browser.close(); }
