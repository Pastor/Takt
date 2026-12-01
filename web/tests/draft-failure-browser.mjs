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
const artifacts = process.env.TAKT_UI_ARTIFACTS || new URL('../../target/ui-artifacts/takt-779/', import.meta.url).pathname;
await mkdir(artifacts, {recursive:true});
const browser = await chromium.launch({headless:true, executablePath:process.env.TAKT_CHROMIUM || '/Users/pastor/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell'});
const context = await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
if (process.env.TAKT_DRAFT_RED_INDEX) {
  assert.equal(process.env.TAKT_DRAFT_RED,'1','baseline document only in explicit RED run');
  const html=await readFile(process.env.TAKT_DRAFT_RED_INDEX,'utf8');
  await context.route(base,route=>route.fulfill({status:200,contentType:'text/html',body:html}));
  assert.ok(process.env.TAKT_DRAFT_RED_STATIC,'exact original static tree is required');
  await context.route('**/b/1da3bc25d3b4/**',route=>{
    const name=new URL(route.request().url()).pathname.split('/b/1da3bc25d3b4/')[1];
    assert.ok(name && !name.includes('..'));
    return route.fulfill({path:`${process.env.TAKT_DRAFT_RED_STATIC}/${name}`});
  });
}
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
let projectNumber=0;
async function openProject(page) {
  await page.locator('#newproject').click(); await page.locator('#newname').fill(`Own_${suffix}_${++projectNumber}`);
  await page.locator('#fromsample').check(); await page.locator('#createproject').click();
  await page.waitForFunction(() => !document.querySelector('#save').hidden && document.querySelector('#editor').textContent.length > 0);
}
const hash = text => createHash('sha256').update(text).digest('hex');
const results = [];
async function failStorage() {
  await a.evaluate(()=>{
    const original=Storage.prototype.setItem;
    window.restoreDraftStorage=()=>{Storage.prototype.setItem=original;};
    Storage.prototype.setItem=function(key,value){
      if(key.startsWith('takt.draft.')) throw new DOMException('own storage failure','QuotaExceededError');
      return original.call(this,key,value);
    };
  });
}
async function readEditor() {
  return a.evaluate(()=>{const root=document.querySelector('#editor'), lines=root.querySelectorAll('.line');return lines.length?[...lines].map(x=>x.textContent).join('\n'):root.innerText.replace(/\r\n?/g,'\n').replace(/\n$/,'');});
}
async function exportSnapshot(source) {
  const downloaded=a.waitForEvent('download');
  await a.locator('#draft-export').click();
  const stream=await (await downloaded).createReadStream(), chunks=[];
  for await(const chunk of stream)chunks.push(chunk);
  const snapshot=JSON.parse(Buffer.concat(chunks).toString());
  assert.equal(snapshot.owner,names[0]);
  assert.equal(hash(snapshot.source),hash(source));
  for(const field of ['scenario','target','args','layout'])assert.equal(typeof snapshot[field],'string');
  return {source:hash(snapshot.source),layout:hash(snapshot.layout),scenario:hash(snapshot.scenario)};
}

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
    const source = `// ${mode === 'large' ? 'own fixture '.repeat(7000) : 'own fixture'}\nstart Latest_${mode} {}`;
    assert.equal(bridge.diagnostics(source).ok,true,'fixture is valid Takt');
    if (mode === 'storage') await failStorage();
    await a.locator('#editor').fill(source);
    assert.equal(await readEditor(),source,'browser input contains the exact latest fixture');
    await b.locator('#session').click(); await identity(a,null);
    await enter(b,names[1],mode==='large'); await identity(a,names[1]);
    assert.equal(await a.locator('#editor').textContent(),'','B never receives A source');
    if(!process.env.TAKT_DRAFT_RED) {
      assert.equal(await a.locator('#draft-reserve').isVisible(),true);
      assert.equal(await a.locator('#draft-export').isVisible(),false,'B cannot export A reserve');
      assert.equal(await a.locator('#draft-choice option').count(),0,'B cannot see A file names');
      assert.match(await a.locator('#draft-reserve-text').textContent(),/Reloading|Перезагрузка/);
    }
    if(mode==='storage') await a.evaluate(()=>window.restoreDraftStorage());
    await b.locator('#session').click(); await identity(a,null);
    await enter(b,names[0]); await identity(a,names[0]);
    await a.locator(`#projects [data-project="${project}"]`).click();
    await a.locator('#openproject').click();
    await a.waitForLoadState('networkidle');
    await a.waitForFunction(()=>document.querySelector('#openfilename').textContent.length>0 && document.querySelector('#editor').textContent.length>0);
    if (!process.env.TAKT_DRAFT_RED) await a.waitForFunction(source=>[...document.querySelectorAll('#editor .line')].map(x=>x.textContent).join('\n')===source,source);
    const actual=await readEditor();
    const recovered=hash(actual)===hash(source);
    results.push({mode,bytes:Buffer.byteLength(source),expected:hash(source),actual:hash(actual),recovered});
    await a.screenshot({path:`${artifacts}/${mode}-${process.env.TAKT_DRAFT_RED?'red':'green'}.png`});
    // Continue through both RED cases, without weakening the final assertion.
    if(!process.env.TAKT_DRAFT_RED) {
      assert.equal(recovered,true,`${mode}: latest A source recovers`);
      assert.equal(await a.locator('#conflict').isVisible(),true,'explicit project opening uses comparison');
      // Select this project's full snapshot, independently of prior reserves.
      assert.notEqual(await a.locator('#draft-choice').inputValue(),'','reserve has a visible default selection');
      const file=await a.locator('#openfilename').textContent();
      const option=await a.locator('#draft-choice option').evaluateAll((nodes,file)=>nodes.find(x=>x.textContent.endsWith(' / '+file))?.value,file);
      assert.notEqual(option,undefined);
      await a.locator('#draft-choice').selectOption(option);
      results.at(-1).export=await exportSnapshot(source);
      const compare=a.waitForEvent('download'); await a.locator('#conflict-export').click();
      const stream=await (await compare).createReadStream(), chunks=[];
      for await(const chunk of stream)chunks.push(chunk);
      assert.equal(hash(Buffer.concat(chunks).toString()),hash(source),'comparison export retains complete source');

    }
    if(await a.locator('#conflict').isVisible()) await a.locator('#conflict-cancel').click();
    if(!process.env.TAKT_DRAFT_RED) {
      const newer=`// refined ${mode}\nstart Refined {}`;
      await a.locator('#editor').fill(newer);
      await b.locator('#session').click(); await identity(a,null);
      await enter(b,names[1]); await identity(a,names[1]);
      assert.equal(await readEditor(),'');
      await b.locator('#session').click(); await identity(a,null);
      await enter(b,names[0]); await identity(a,names[0]);
      await a.locator(`#projects [data-project="${project}"]`).click();
      await a.locator('#openproject').click(); await a.waitForLoadState('networkidle');
      await a.waitForFunction(source=>[...document.querySelectorAll('#editor .line')].map(x=>x.textContent).join('\n')===source,newer);
      assert.equal(await readEditor(),newer,'latest small edit supersedes older memory reserve');
      results.at(-1).refined=hash(newer);
      if(await a.locator('#conflict').isVisible())await a.locator('#conflict-cancel').click();
    }
    await b.locator('#session').click(); await identity(a,null);
    await enter(b,names[0]); await identity(a,names[0]);
  }
  if (!process.env.TAKT_DRAFT_RED) for(const mode of ['large','storage']) {
    const source=`// ${mode==='large'?'personal fixture '.repeat(5000):'personal fixture'}\nstart PersonalLatest {}`;
    assert.equal(bridge.diagnostics(source).ok,true);
    if(mode==='storage')await failStorage();
    await a.locator('#editor').fill(source); assert.equal(await readEditor(),source);
    await b.locator('#session').click(); await identity(a,null);
    await enter(b,names[1]); await identity(a,names[1]);
    assert.equal(await readEditor(),'');
    assert.equal(await a.locator('#draft-export').isVisible(),false);
    // Reload only B's page: the page retaining A's reserve must survive it.
    await b.reload(); await ready(b);
    if(mode==='storage')await a.evaluate(()=>window.restoreDraftStorage());
    await b.locator('#session').click(); await identity(a,null);
    await enter(b,names[0]); await identity(a,names[0]);
    assert.equal(await readEditor(),'','memory-only personal snapshot requires explicit restore');
    const option=await a.locator('#draft-choice option').evaluateAll(nodes=>nodes.find(x=>x.textContent==='Personal buffer'||x.textContent==='Личный буфер')?.value);
    assert.notEqual(option,undefined); await a.locator('#draft-choice').selectOption(option);
    const exported=await exportSnapshot(source);
    await a.locator('#draft-recover').click();
    assert.equal(await readEditor(),source,'personal reserve restored by its owner');
    const newer=`// refined personal ${mode}\nstart PersonalRefined {}`;
    await a.locator('#editor').fill(newer);
    for(let repeat=0;repeat<2;repeat++) {
      await b.locator('#session').click(); await identity(a,null);
      await enter(b,names[1]); await identity(a,names[1]);
      await b.locator('#session').click(); await identity(a,null);
      await enter(b,names[0]); await identity(a,names[0]);
      assert.equal(await readEditor(),'','returning without restoring never consumes a reserve');
    }
    await a.locator('#draft-choice').selectOption(option);
    await a.locator('#draft-recover').click();
    assert.equal(await readEditor(),newer,'personal reserve updates after editing and survives another identity round trip');
    results.push({mode:`personal-${mode}`,bytes:Buffer.byteLength(source),recovered:true,export:exported,refined:hash(newer)});
    for(const width of [1440,375]) {
      await a.setViewportSize({width,height:width===375?812:900});
      assert.equal(await a.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await a.screenshot({path:`${artifacts}/personal-${mode}-${width}.png`});
    }
    await a.setViewportSize({width:1440,height:900});
  }
  await writeFile(`${artifacts}/${process.env.TAKT_DRAFT_RED?'red':'green'}.json`,JSON.stringify({results,errors},null,2));
  assert.deepEqual(errors,[]);
  assert.equal(results.every(x=>x.recovered),true,'both full snapshots survive storage refusal');
} catch(error) {
  await a.screenshot({path:`${artifacts}/failure.png`});
  await writeFile(`${artifacts}/failure.json`,JSON.stringify({results,errors},null,2));
  throw error;
} finally { await browser.close(); }
