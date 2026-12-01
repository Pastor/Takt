// Real own loopback API, two tabs and deferred File I/O; no request interception.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.TAKT_PLAYWRIGHT_PATH||'/Users/pastor/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base=process.env.TAKT_UI_URL||'http://127.0.0.1:58781';
assert.equal(new URL(base).hostname,'127.0.0.1');
const out=process.env.TAKT_UI_ARTIFACTS||new URL('../../target/ui-artifacts/takt-781/',import.meta.url).pathname;
await mkdir(out,{recursive:true});
const tag=Date.now().toString(36), names=[`import_${tag}_a`,`import_${tag}_b`],password=`own-${tag}-only`;
async function api(path,token,method='GET',body,status=200){
  const r=await fetch(`${base}/api/${path}`,{method,headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=await r.json();assert.equal(r.status,status,JSON.stringify({path,data}));return data;
}
const users=await Promise.all(names.map(login=>api('register',null,'POST',{login,password},201)));
const tokens=users.map(x=>x.access_token);
const projects=[];
for(let i=0;i<2;i++){
 const p=await api('projects',tokens[i],'POST',{name:`Import${i}`},201);
 await api(`projects/${p.id}/files/model.takt`,tokens[i],'PUT',{text:'model Demo { start Idle {} }\nstart Main = Demo;'});
 await api(`projects/${p.id}`,tokens[i],'PATCH',{main_file:'model.takt'});projects.push(p);
}
const another=await api('projects',tokens[1],'POST',{name:'Other target'},201);
await api(`projects/${another.id}/files/other.takt`,tokens[1],'PUT',{text:'start Other;'});
const archiveResponse=await fetch(`${base}/api/projects/${projects[0].id}/archive`,{headers:{authorization:`Bearer ${tokens[0]}`}});
assert.equal(archiveResponse.status,200);const archive=Buffer.from(await archiveResponse.arrayBuffer());
const browser=await chromium.launch({headless:true,executablePath:process.env.TAKT_CHROMIUM||'/Users/pastor/Library/Caches/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-mac-arm64/chrome-headless-shell'});
const context=await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'});
const a=await context.newPage(),b=await context.newPage(),errors=[],observations=[],requests=[],trustedEvents=[];
for(const page of [a,b])page.on('pageerror',e=>errors.push(e.message));
a.on('request',r=>{if(r.url().includes('/api/')&&['POST','PUT','PATCH','DELETE'].includes(r.method())) requests.push({url:new URL(r.url()).pathname,method:r.method()});});
const ready=page=>page.waitForFunction(()=>document.querySelector('#editor')?.contentEditable==='true');
async function enter(page,index){
 if(await page.evaluate(()=>document.body.dataset.auth==='in')){await page.locator('#session').click();await page.waitForFunction(()=>document.body.dataset.auth==='out');}
 await page.locator('#session').click();await page.locator('#login').fill(names[index]);await page.locator('#password').fill(password);await page.locator('#signin').click();
 await page.waitForFunction(login=>document.querySelector('#whoami-bar').textContent===login,names[index]);
 await a.waitForFunction(login=>document.querySelector('#whoami-bar').textContent===login,names[index]);
}
async function open(id){
 if(await a.locator('#closeproject').isVisible())await a.locator('#closeproject').click();
 await a.locator(`[data-project="${id}"]`).dblclick();
 await a.waitForFunction(id=>document.querySelector('#tree')?.dataset?.project===id||[...document.querySelectorAll('#tree [data-file]')].length>0,id);
}
async function gate(selector,name,buffer){
 await a.evaluate(name=>{
   window.importReadStarted=false;
   const originalText=File.prototype.text, originalBytes=File.prototype.arrayBuffer;
   for(const [method,original] of [['text',originalText],['arrayBuffer',originalBytes]])File.prototype[method]=function(){
     if(this.name!==name)return original.call(this);
     window.importReadStarted=true;
     return new Promise((resolve,reject)=>{window.releaseImport=async()=>{try{resolve(await original.call(this));}catch(e){reject(e);}};});
   };
 },name);
 await a.locator(selector).setInputFiles({name,mimeType:name.endsWith('.zip')?'application/zip':'application/json',buffer});
 await a.waitForFunction(()=>window.importReadStarted);
}
async function release(){await a.evaluate(async()=>{await window.releaseImport();await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});}
async function noRequests(label,action){requests.length=0;await action();const contextChangeRequests=requests.splice(0);await release();assert.deepEqual(requests,[],label);observations.push({case:label,modifyingRequestsAfterRelease:0,contextChangeRequests,ok:true});console.log(label+' passed');}
await a.exposeFunction('recordSessionEvent',value=>trustedEvents.push(value));
await a.addInitScript(()=>addEventListener('storage',event=>{if(event.key==='takt.session.v1')window.recordSessionEvent(event.isTrusted);}));
try{
 await a.goto(base);await ready(a);await b.goto(base);await ready(b);await enter(b,0);
 await gate('#upload','from-a.zip',archive);
 await noRequests('archive A read -> B login',()=>enter(b,1));
 assert.equal((await api('projects',tokens[1])).length,2,'B has no imported A archive');
 await enter(b,0);await open(projects[0].id);
 await gate('#filepick','from-a.takt',Buffer.from('start FromA;'));
 await noRequests('file A read -> B project',async()=>{await enter(b,1);await open(projects[1].id);});
 assert.ok(!(await api(`projects/${projects[1].id}`,tokens[1])).files.some(f=>f.name==='from-a.takt'));
 await gate('#filepick','target-change.takt',Buffer.from('start OldTarget;'));
 await noRequests('same identity changed project',()=>open(another.id));
 await open(projects[1].id);
 // A different selected tree entry while local file text is pending.
 await api(`projects/${projects[1].id}/files/second.takt`,tokens[1],'PUT',{text:'start Second;'});
 await a.reload();await ready(a);await a.locator('#tree [data-file="second.takt"]').waitFor();
 await gate('#filepick','selection-change.takt',Buffer.from('start OldSelection;'));
 await noRequests('same identity changed selected file',async()=>{await a.locator('#tree [data-file="second.takt"]').click();});
 await a.locator('#closeproject').click();
 await a.locator('#closeproject').waitFor({state:'hidden'});
 await enter(b,0);
 await gate('#scenario-import','old-scenario.json',Buffer.from('[]'));
 await noRequests('scenario A read -> B buffer',async()=>{await enter(b,1);});
 assert.equal(await a.locator('#scenario').textContent(),'');
 // New file selection stays in the input when the old read completes.
 await gate('#scenario-import','old-selection.json',Buffer.from('[]'));
 await a.evaluate(()=>{window.releaseOldImport=window.releaseImport;});
 await gate('#scenario-import','new-selection.json',Buffer.from('[]'));
 await a.evaluate(async()=>{await window.releaseOldImport();await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
 assert.equal(await a.locator('#scenario-import').evaluate(input=>input.files[0]?.name),'new-selection.json','old finally must retain newer pending File');
 assert.equal(await a.locator('#scenario').textContent(),'');
 await release();
 assert.equal(await a.locator('#scenario').textContent(),'[]');
 observations.push({case:'new scenario selection wins',ok:true});
 // Real positive archive and file import, using unmodified transport/backend.
 await enter(b,0);
 await a.locator('#upload').setInputFiles({name:'positive.zip',mimeType:'application/zip',buffer:archive});
 await a.waitForFunction(()=>!document.querySelector('#closeproject').hidden);
 const positive=a.waitForResponse(r=>r.url().endsWith('/files/positive.takt')&&r.request().method()==='PUT');
 await a.locator('#filepick').setInputFiles({name:'positive.takt',mimeType:'text/plain',buffer:Buffer.from('model Positive { start Idle {} }\nstart Main = Positive;')});
 assert.equal((await positive).status(),200);
 await a.waitForFunction(()=>document.querySelector('#openfilename').textContent==='positive.takt');
 assert.equal(await a.locator('#filepick').inputValue(),'');
 await a.waitForFunction(()=>document.querySelector('#say').textContent.includes('positive.takt'));
 observations.push({case:'real successful archive and file import',ok:true});
 await a.screenshot({path:`${out}/positive-1440.png`});
 // Hold the second real GET body: readProjectTexts reads first, openFile reads second.
 await a.evaluate(()=>{
   const original=window.fetch;let reads=0;
   window.fetch=async(...args)=>{
     const response=await original(...args);
     if(String(args[0]).endsWith('/files/tail.takt')&&(!args[1]?.method||args[1].method==='GET')&&++reads===2){
       const json=response.json.bind(response);
       response.json=async()=>{const body=await json();window.tailReadStarted=true;await new Promise(resolve=>{window.releaseTail=resolve;});return body;};
     }
     return response;
   };
 });
 await a.locator('#filepick').setInputFiles({name:'tail.takt',mimeType:'text/plain',buffer:Buffer.from('start Tail;')});
 await a.waitForFunction(()=>window.tailReadStarted);
 await enter(b,1);
 const newNotice=await a.locator('#say').textContent();requests.length=0;
 await a.evaluate(async()=>{window.releaseTail();await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
 assert.equal(await a.locator('#say').textContent(),newNotice,'old openFile completion must not announce success in B');
 assert.deepEqual(requests,[]);
 observations.push({case:'real openFile swallowed stale body completion: no old success notice in B',ok:true});
 const trusted=trustedEvents;
 assert.ok(trusted.length>=4&&trusted.every(Boolean));assert.deepEqual(errors,[]);
 await a.screenshot({path:`${out}/green-1440.png`});
 await writeFile(`${out}/ui.json`,JSON.stringify({base,source:'actual built client / real API',build:await (await fetch(`${base}/version.json`)).json(),accounts:names,projects:projects.map(x=>x.id),observations,trustedEvents:trusted.length,pageErrors:errors},null,2));
 console.log(JSON.stringify({observations,trustedEvents:trusted.length,pageErrors:errors}));
}catch(error){await a.screenshot({path:`${out}/failure.png`});throw error;}finally{await browser.close();}
