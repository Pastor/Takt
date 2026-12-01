// Настоящие storage-event в двух вкладках, собственный локальный UI/API.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Bridge} from '../static/bridge.js';
import {createRequire} from 'node:module';
import {mkdir, writeFile, readFile} from 'node:fs/promises';
const require = createRequire(import.meta.url);
const {chromium} = require(process.env.TAKT_PLAYWRIGHT_PATH || '/Users/pastor/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base = process.env.TAKT_UI_URL || 'http://127.0.0.1:58779/';
assert.equal(new URL(base).hostname, '127.0.0.1', 'only own loopback backend');
const artifacts = process.env.TAKT_UI_ARTIFACTS || new URL('../../docs/measurements/takt-779/', import.meta.url).pathname;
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
let projectNumber=0;
async function openProject(page) {
  await page.locator('#newproject').click(); await page.locator('#newname').fill(`Own_${suffix}_${++projectNumber}`);
  await page.locator('#fromsample').check(); await page.locator('#createproject').click();
  await page.waitForFunction(() => !document.querySelector('#save').hidden && document.querySelector('#editor').textContent.length > 0);
}
const hash = text => createHash('sha256').update(text).digest('hex');
const results = [];
try {
  await a.goto(base); await ready(a); await enter(a,names[0],true);
  await b.goto(base); await ready(b);
  const {instance} = await WebAssembly.instantiate(await readFile(process.env.TAKT_CORE_WASM), {});
  const bridge = new Bridge(instance.exports);
  for (const mode of ['large','storage']) {
    await openProject(a);
    const project = await a.evaluate(async()=>{
      const url=new URL('./account.js',[...document.scripts].find(x=>x.src.endsWith('/boot.js')).src);
      return (await import(url.href)).projectId();
    });
    const source = `// ${mode === 'large' ? 'own fixture '.repeat(7000) : 'own fixture'}\nstart Latest_${mode} {}\n`;
    assert.equal(bridge.diagnostics(source).ok,true,'fixture is valid Takt');
    if (mode === 'storage') await a.evaluate(()=>{
      const original=Storage.prototype.setItem;
      window.restoreDraftStorage=()=>{Storage.prototype.setItem=original;};
      Storage.prototype.setItem=function(key,value){
        if(key.startsWith('takt.draft.')) throw new DOMException('own storage failure','QuotaExceededError');
        return original.call(this,key,value);
      };
    });
    await a.locator('#editor').fill(source);
    await b.locator('#session').click(); await identity(a,null);
    await enter(b,names[1],mode==='large'); await identity(a,names[1]);
    assert.equal(await a.locator('#editor').textContent(),'','B never receives A source');
    if(mode==='storage') await a.evaluate(()=>window.restoreDraftStorage());
    await b.locator('#session').click(); await identity(a,null);
    await enter(b,names[0]); await identity(a,names[0]);
    await a.locator(`#projects [data-project="${project}"]`).click();
    await a.locator('#openproject').click();
    await a.waitForFunction(()=>!document.querySelector('#save').hidden);
    const actual=await a.locator('#editor').textContent();
    const recovered=hash(actual)===hash(source);
    results.push({mode,bytes:Buffer.byteLength(source),expected:hash(source),actual:hash(actual),recovered});
    await a.screenshot({path:`${artifacts}/${mode}-${process.env.TAKT_DRAFT_RED?'red':'green'}.png`});
    // Continue through both RED cases, without weakening the final assertion.
    if(!process.env.TAKT_DRAFT_RED) {
      assert.equal(recovered,true,`${mode}: latest A source recovers`);
      assert.equal(await a.locator('#conflict').isVisible(),true,'explicit project opening uses comparison');
    }
    await a.locator('#conflict-cancel').click({timeout:1000}).catch(()=>{});
    await a.evaluate(async()=>{
      const url=new URL('./account.js',[...document.scripts].find(x=>x.src.endsWith('/boot.js')).src);
      // Session switch in neighbour detaches; no project close/save of large fixture.
    });
    await b.locator('#session').click(); await identity(a,null);
    await enter(b,names[0]); await identity(a,names[0]);
  }
  await writeFile(`${artifacts}/${process.env.TAKT_DRAFT_RED?'red':'green'}.json`,JSON.stringify({results,errors},null,2));
  assert.deepEqual(errors,[]);
  assert.equal(results.every(x=>x.recovered),true,'both full snapshots survive storage refusal');
} finally { await browser.close(); }
