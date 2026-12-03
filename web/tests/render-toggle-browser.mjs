// Выбор документа проверяется полным клиентом с реальным WASM/GIF worker.
// Собственный loopback API позволяет задержать ответ, не меняя клиентский fetch.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.TAKT_PLAYWRIGHT_PATH||'playwright');
const root=fileURLToPath(new URL('../static/',import.meta.url));
const wasm=process.argv[2];assert.ok(wasm,'pass core WASM');
const source='model Selected { start Idle {} }\nstart Main = Selected;';
const gif=await readFile(new URL('./data/gif/disposal.gif',import.meta.url));
const svg=await readFile(new URL('../../docs/examples/stacker/resources/stacker-overview.svg',import.meta.url));
const meta={id:'selection',name:'Selection',owner:'local',level:'view',revision:1,main_file:'model.takt',files:[{name:'model.takt',kind:'takt'},{name:'slow.takt',kind:'takt'},{name:'movie.gif',kind:'gif'},{name:'readme.md',kind:'markdown'},{name:'model-cold.json',kind:'scenario'},{name:'model.takt-ui',kind:'layout'},{name:'model.takt-map',kind:'address_map'},{name:'slow.md',kind:'markdown'}]};
const markdown='# Selected explanation\n\n![Plan](resources/plan.svg)\n\n'+Array.from({length:80},(_,i)=>`Paragraph ${i+1}: document content.`).join('\n\n');
let resourceReads=0,fileWrites=0;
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
 if(name==='/api/projects/selection/resources')return json([{name:'plan.svg',version:1,size_bytes:svg.length}]);
 if(name==='/api/projects/selection/resources/plan.svg'){resourceReads++;res.setHeader('Content-Type','image/svg+xml');return res.end(svg);}
 if(name.startsWith('/api/projects/selection/files/')){
  const file=name.split('/').at(-1);
  if(req.method==='PUT')fileWrites++;
  if(delayed===file){delayed=null;await new Promise(resolve=>{release=resolve;started();});}
  return json({name:file,kind:file.endsWith('.gif')?'gif':file.endsWith('.md')?'markdown':file.endsWith('.json')?'scenario':file.endsWith('.takt-ui')?'layout':file.endsWith('.takt-map')?'address_map':'takt',text:file.endsWith('.gif')?gif.toString('base64'):file.endsWith('.md')?markdown:file.endsWith('.json')?'[]':file.endsWith('.takt-ui')?'':source,...(file.endsWith('.gif')?{encoding:'base64'}:{}),revision:1});
 }
 if(name.startsWith('/api/'))return json(name.endsWith('/me')?{login:'local',role:'user',has_password:true,used_bytes:0,quota_bytes:102400}:[]);
 const file=path.resolve(root,`.${name==='/'||name.startsWith('/p/')?'/index.html':name}`);
 if(!file.startsWith(root))return res.writeHead(403).end();
 res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':file.endsWith('.json')?'application/json':'application/octet-stream');res.end(await readFile(file));
}catch{res.writeHead(404).end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,...(process.env.TAKT_CHROMIUM?{executablePath:process.env.TAKT_CHROMIUM}:{})});
const context=await browser.newContext({viewport:{width:1440,height:1000}});
const page=await context.newPage(),errors=[];
page.on('pageerror',error=>errors.push(String(error)));
await page.addInitScript(()=>{
 if(!localStorage.getItem('takt.session.v1')){
  localStorage.setItem('takt.session.v1',JSON.stringify({access:'local',refresh:'local',login:'local',role:'user'}));
  localStorage.setItem('takt.ui.panel','none');
 }
 localStorage.setItem('takt.lang','ru');
});
const ready=()=>page.waitForFunction(()=>document.querySelector('#editor')?.contentEditable==='true');
const choose=async(name)=>{await page.locator(`#tree [data-file="${name}"]`).click();await page.waitForFunction(name=>name.endsWith('.takt-ui')?!document.querySelector('[data-panel="scheme"]').hidden:document.querySelector('#openfilename').textContent===name,name);};
const pref=key=>page.evaluate(key=>localStorage.getItem(key),key);
const hidden=async()=>{assert.equal(await page.locator('#showrender').isVisible(),false);assert.equal(await page.locator('#doc').isVisible(),false);};
const pressed=async(id,value)=>assert.equal(await page.locator(id).getAttribute('aria-pressed'),String(value));
const replacement=async()=>{
 assert.equal(await page.locator('#editor').isVisible(),false);
 assert.equal(await page.locator('#doc').evaluate(e=>e.parentElement.classList.contains('pane-source')),true);
 assert.equal(await page.locator('.pane-result').isVisible(),false);assert.equal(await page.locator('#split').isVisible(),false);
 const [doc,pane,toolbar]=await Promise.all([page.locator('#doc').boundingBox(),page.locator('.pane-source').boundingBox(),page.locator('.pane-source > .pane-toolbar').boundingBox()]);
 assert.ok(doc&&pane&&toolbar);assert.ok(Math.abs(doc.width-toolbar.width)<1);assert.ok(Math.abs(doc.width-pane.width)<=2);assert.ok(Math.abs(doc.y-(toolbar.y+toolbar.height))<2);assert.ok(Math.abs(doc.y+doc.height-pane.y-pane.height)<2);
 assert.ok(doc.width>300&&doc.height>100);
};
try{
 await page.goto(base);await ready();await hidden();assert.equal(await pref('takt.ui.render'),'0');
 await page.locator('[data-project="selection"]').dblclick();await page.locator('#editor').waitFor({state:'visible'});await hidden();
 await choose('readme.md');await page.locator('#showrender').waitFor({state:'visible'});await pressed('#showrender',false);
 assert.equal(await page.locator('#doc').isVisible(),false);assert.equal(resourceReads,0);
 assert.equal(await page.locator('#showrender').evaluate(e=>e.previousElementSibling.id),'showverify');
 await page.locator('#showrender').click();await page.waitForFunction(()=>document.querySelector('#doc img')?.naturalWidth>0);
 await pressed('#showrender',true);assert.equal(await pref('takt.ui.render'),'1');assert.equal(await pref('takt.ui.panel'),'none');
 assert.equal(await page.locator('#showgen').isVisible(),false);await replacement();
 if(process.env.TAKT_RENDER_SCREENSHOT)await page.screenshot({path:process.env.TAKT_RENDER_SCREENSHOT});
 // Rendering replaces the editor without writing files or losing local edits/scroll.
 await page.locator('#showrender').click();assert.equal(await page.locator('#editor').isVisible(),true);
 const edited=markdown+'\n\nUnsaved local amendment';await page.locator('#editor').fill(edited);
 await page.waitForFunction(()=>document.querySelector('#editor .line:last-child')?.textContent==='Unsaved local amendment');
 await page.locator('#editor').evaluate(e=>e.scrollTop=160);const editorTop=await page.locator('#editor').evaluate(e=>e.scrollTop);assert.ok(editorTop>0);
 await page.locator('#showrender').click();await replacement();assert.match(await page.locator('#doc').textContent(),/Unsaved local amendment/);
 await page.locator('#showrender').click();assert.equal(await page.locator('#editor').evaluate(e=>[...e.querySelectorAll('.line')].map(line=>line.textContent).join('\n')),edited);assert.equal(await page.locator('#editor').evaluate(e=>e.scrollTop),editorTop);assert.equal(fileWrites,0);
 await page.locator('#editor').fill(markdown);await page.locator('#showrender').click();await replacement();
 // A mobile output selection cannot hide the replacement document.
 await page.setViewportSize({width:720,height:900});await page.locator('#modes [data-mode=output]').click();await replacement();
 assert.equal(await page.locator('body').getAttribute('data-mode'),'source');assert.equal(await pref('takt.ui.panel'),'none');
 await page.setViewportSize({width:1440,height:1000});
 // Persist ON over reload, although model generation is OFF.
 await page.reload();await ready();await choose('readme.md');await pressed('#showrender',true);await page.waitForFunction(()=>document.querySelector('#doc img')?.naturalWidth>0);
 await replacement();
 await choose('model.takt');await hidden();await pressed('#showgen',false);
 await page.locator('#showgen').click();await pressed('#showgen',true);assert.equal(await pref('takt.ui.render'),'1');
 await choose('readme.md');await pressed('#showrender',true);await page.locator('#showrender').click();await pressed('#showrender',false);
 assert.equal(await page.locator('.pane-result').isVisible(),false);assert.equal(await pref('takt.ui.panel'),'output');
 // Persist OFF over reload and keep the model generator ON.
 await page.reload();await ready();await pressed('#showgen',true);await choose('readme.md');await pressed('#showrender',false);
 assert.equal(await page.locator('#doc').isVisible(),false);assert.equal(await page.locator('.pane-result').isVisible(),false);
 await page.locator('#showrender').click();await pressed('#showrender',true);
 for(const name of ['model-cold.json','model.takt-ui','model.takt-map','movie.gif']){await choose(name);await hidden();assert.equal(await pref('takt.ui.render'),'1');}
 await choose('readme.md');await pressed('#showrender',true);await page.waitForFunction(()=>document.querySelector('#doc img')?.naturalWidth>0);
 // A late Markdown read cannot restore the render toggle over a newer file.
 const pending=gate('slow.md');await page.locator('#tree [data-file="slow.md"]').click();await pending;await hidden();
 await choose('model.takt');const done=page.waitForResponse(r=>r.url().endsWith('/files/slow.md'));release();await (await done).finished();
 await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await hidden();
 await page.locator('#closeproject').click();await page.waitForFunction(()=>document.body.dataset.document==='none');await hidden();
 assert.equal(await pref('takt.ui.render'),'1');await page.reload();await ready();await hidden();
 assert.equal(await pref('takt.ui.render'),'1');assert.deepEqual(errors,[]);
 console.log('render toggle browser PASS: full-pane replacement bounds, editor text/scroll retained, toggle no PUT, narrow output remap, adjacent button, Markdown-only, ON/OFF reload, independent generation, late Markdown guard, no project');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
