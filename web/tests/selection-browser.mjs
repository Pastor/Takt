// Выбор документа проверяется полным клиентом с реальным WASM/GIF worker.
// Собственный loopback API позволяет задержать ответ, не меняя клиентский fetch.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {encodeState} from '../static/share.js';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.TAKT_PLAYWRIGHT_PATH||'playwright');
const root=fileURLToPath(new URL('../static/',import.meta.url));
const wasm=process.argv[2];assert.ok(wasm,'pass core WASM');
const source='model Selected { start Idle {} }\nstart Main = Selected;';
const legacy='model Yesterday { start Old {} }\nstart Main = Yesterday;';
const gif=await readFile(new URL('./data/gif/disposal.gif',import.meta.url));
const meta={id:'selection',name:'Selection',owner:'local',level:'view',revision:1,main_file:'model.takt',files:[{name:'model.takt',kind:'takt'},{name:'slow.takt',kind:'takt'},{name:'movie.gif',kind:'gif'},{name:'readme.md',kind:'markdown'},{name:'model-cold.json',kind:'scenario'},{name:'model.takt-ui',kind:'layout'}]};
let delayed=null,release=null,started=null;
function gate(name){delayed=name;return new Promise(resolve=>{started=resolve;});}
const server=createServer(async(req,res)=>{try{
 const name=new URL(req.url,'http://localhost').pathname;
 const json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
 if(name==='/version.json')return json({wasm:'/takt.wasm'});
 if(name==='/takt.wasm'){res.setHeader('Content-Type','application/wasm');return res.end(await readFile(wasm));}
 if(name==='/api/projects')return json([meta]);
 if(name==='/api/projects/missing'){res.statusCode=404;return json({error:'not_found'});}
 if(name==='/api/projects/selection')return json(meta);
 if(name.startsWith('/api/projects/selection/files/')){
  const file=name.split('/').at(-1);
  if(delayed===file){delayed=null;await new Promise(resolve=>{release=resolve;started();});}
  return json({name:file,kind:file.endsWith('.gif')?'gif':file.endsWith('.md')?'markdown':'takt',text:file.endsWith('.gif')?gif.toString('base64'):file.endsWith('.md')?'# Selected explanation':file.endsWith('.json')?'[]':file.endsWith('.takt-ui')?'':source,...(file.endsWith('.gif')?{encoding:'base64'}:{}),revision:1});
 }
 if(name.startsWith('/api/'))return json(name.endsWith('/me')?{login:'local',role:'user',has_password:true,used_bytes:0,quota_bytes:102400}:[]);
 const file=path.resolve(root,`.${name==='/'||name.startsWith('/p/')?'/index.html':name}`);
 if(!file.startsWith(root))return res.writeHead(403).end();
 res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':file.endsWith('.json')?'application/json':'application/octet-stream');res.end(await readFile(file));
}catch{res.writeHead(404).end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,...(process.env.TAKT_CHROMIUM?{executablePath:process.env.TAKT_CHROMIUM}:{})});
const out=process.env.TAKT_UI_ARTIFACTS||'/tmp/takt807-ui';await mkdir(out,{recursive:true});
const context=await browser.newContext({viewport:{width:1440,height:1000}});
const page=await context.newPage(),errors=[];
page.on('pageerror',error=>errors.push(String(error)));
page.on('dialog',dialog=>dialog.accept());
await page.addInitScript(()=>{localStorage.setItem('takt.session.v1',JSON.stringify({access:'local',refresh:'local',login:'local',role:'user'}));localStorage.setItem('takt.lang','ru');});
const settle=async response=>{await (await response).finished();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));};
const ready=()=>page.waitForFunction(()=>document.querySelector('#editor')?.contentEditable==='true');
const empty=async()=>{await page.waitForFunction(()=>document.body.dataset.document==='none');assert.equal(await page.locator('#editor').isVisible(),false);assert.equal(await page.locator('.pane-result').isVisible(),false);assert.equal(await page.locator('.work-diag').isVisible(),false);assert.equal(await page.locator('#format').isVisible(),false);assert.equal(await page.locator('.gif-toolbar').first().isVisible(),false);};
const open=async()=>{await page.locator('[data-project="selection"]').dblclick();await page.waitForFunction(()=>document.body.dataset.document==='text');await page.locator('#editor').waitFor({state:'visible'});};
try{
 await page.goto(base);await ready();await empty();
 await page.evaluate(text=>localStorage.setItem('takt.draft.v1',JSON.stringify({source:text})),legacy);
 await page.reload();await ready();await page.locator('#draft-recover').waitFor({state:'visible'});await empty();
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('takt.draft.v1')).source),legacy);
 await page.screenshot({path:path.join(out,'empty-1440.png')});
 await page.locator('#draft-recover').click();await page.locator('#editor').waitFor({state:'visible'});assert.equal(await page.locator('#editor').innerText(),legacy);
 // A real second-tab storage event must retain the personal draft without opening it.
 const peer=await page.context().newPage();await peer.goto(base);await peer.waitForFunction(()=>document.querySelector('#editor')?.contentEditable==='true');
 await peer.evaluate(()=>localStorage.setItem('takt.session.v1',JSON.stringify({access:'other',refresh:'other',login:'other',role:'user'})));
 await page.waitForFunction(()=>document.querySelector('#whoami-bar').textContent==='other');await empty();
 await peer.evaluate(()=>localStorage.setItem('takt.session.v1',JSON.stringify({access:'local',refresh:'local',login:'local',role:'user'})));
 await page.waitForFunction(()=>document.querySelector('#whoami-bar').textContent==='local');await empty();
 await page.locator('#draft-recover').click();await page.locator('#editor').waitFor({state:'visible'});assert.equal(await page.locator('#editor').innerText(),legacy);
 await peer.close();
 await open();assert.equal(await page.locator('#editor').innerText(),source);
 await page.locator('#tree [data-file="movie.gif"]').click();await page.locator('.gif-toolbar').first().waitFor({state:'visible'});assert.match(await page.locator('#openfile').textContent(),/movie.gif/);assert.equal(await page.locator('.pane-result').isVisible(),false);assert.equal(await page.locator('.work-diag').isVisible(),false);
 await page.locator('#tree [data-file="readme.md"]').click();await page.locator('#editor').waitFor({state:'visible'});assert.equal(await page.locator('.gif-toolbar').first().isVisible(),false);assert.match(await page.locator('#editor').innerText(),/Selected explanation/);
 await page.locator('#tree [data-file="model-cold.json"]').click();await page.locator('#scenario').waitFor({state:'visible'});assert.equal(await page.locator('#editor').isVisible(),false);
 await page.locator('#tree [data-file="model.takt-ui"]').click();await page.locator('[data-panel="scheme"]').waitFor({state:'visible'});assert.equal(await page.locator('#scenario').isVisible(),false);
 await page.locator('#closeproject').click();await page.locator('#closeproject').waitFor({state:'hidden'});await empty();
 await page.reload();await ready();await empty();
 await open();
 // A delayed text read cannot reopen a closed project.
 let pending=gate('slow.takt');await page.locator('#tree [data-file="slow.takt"]').click();await pending;await empty();
 await page.locator('#closeproject').click();await page.locator('#closeproject').waitFor({state:'hidden'});const done=page.waitForResponse(r=>r.url().endsWith('/files/slow.takt'));release();await settle(done);await empty();
 await open();
 // A delayed text read cannot replace a newer GIF selection.
 pending=gate('slow.takt');await page.locator('#tree [data-file="slow.takt"]').click();await pending;
 await page.locator('#tree [data-file="movie.gif"]').click();await page.locator('.gif-toolbar').first().waitFor({state:'visible'});const late=page.waitForResponse(r=>r.url().endsWith('/files/slow.takt'));release();await settle(late);
 await page.waitForFunction(()=>document.body.dataset.document==='gif');assert.equal(await page.locator('#editor').isVisible(),false);assert.equal(await page.locator('#openfilename').textContent(),'movie.gif');
 // A late layout-pair read also cannot reopen the scheme over a newer GIF.
 pending=gate('model.takt-ui');await page.locator('#tree [data-file="model.takt-ui"]').click();await pending;
 await page.locator('#tree [data-file="movie.gif"]').click();await page.locator('.gif-toolbar').first().waitFor({state:'visible'});
 const layoutDone=page.waitForResponse(r=>r.url().endsWith('/files/model.takt-ui'));release();await settle(layoutDone);
 await page.waitForFunction(()=>document.body.dataset.document==='gif');assert.equal(await page.locator('[data-panel="scheme"]').isVisible(),false);
 await page.setViewportSize({width:375,height:812});assert.equal(await page.locator('#editor').isVisible(),false);assert.equal(await page.locator('.pane-result').isVisible(),false);await page.screenshot({path:path.join(out,'gif-375.png')});
 await page.setViewportSize({width:1440,height:1000});await page.locator('#closeproject').click();await empty();
 // Failed previous-project restore must not fall back to displaying the old draft.
 await page.evaluate(()=>localStorage.setItem('takt.ui.project','missing'));
 await page.reload();await ready();await empty();
 // Explicit public project and share snapshot remain valid standalone sources.
 await page.goto(base+'/p/selection');await ready();await page.locator('#editor').waitFor({state:'visible'});assert.equal(await page.locator('#editor').innerText(),source);
 await page.locator('#closeproject').click();await empty();
 assert.equal(new URL(page.url()).pathname,'/');await page.reload();await ready();await empty();
 const hash=await encodeState({source:legacy});await page.goto(base+'/?snapshot=1#'+hash);await ready();await page.locator('#editor').waitFor({state:'visible'});assert.equal(await page.locator('#editor').innerText(),legacy);
 // A standalone snapshot stays valid until a newer project selection supersedes it.
 await page.reload();await ready();await page.locator('#editor').waitFor({state:'visible'});assert.equal(await page.locator('#editor').innerText(),legacy);
 await open();assert.equal(new URL(page.url()).hash,'');
 await page.locator('#closeproject').click();await empty();await page.reload();await ready();await empty();
 assert.deepEqual(errors,[]);console.log('TAKT-807: empty, retained/recovered draft, text/GIF/markdown/scenario/layout, cross-tab draft, close/reload, failed restore, delayed read close/newer selection, public project and snapshot: PASS');
}finally{release?.();await browser.close();await new Promise(resolve=>server.close(resolve));}
