// Real Markdown/img rendering and authenticated resources, isolated loopback fixture.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.TAKT_PLAYWRIGHT_PATH||'playwright');
const root=fileURLToPath(new URL('../static/',import.meta.url));
const svg=process.env.TAKT_RESOURCE_SVG?await readFile(process.env.TAKT_RESOURCE_SVG):Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240" viewBox="0 0 400 240"><rect width="400" height="240" fill="white"/><path stroke="black" stroke-width="8" d="M20 20L380 220M20 220L380 20"/></svg>');
const text='# Штабелятор\n\n![Общая схема](resources/stacker-overview.svg)\n\n![Не загружать](https://example.com/secret.png)\n\n## Требования\n\n1. Пример';
let uploaded=false, version=0, reads=0, foreign=0;
const html=`<!doctype html><html lang="ru"><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body style="margin:0;padding:20px"><input type="file" id="upload" accept=".svg,.png"><article id="doc" class="doc" style="width:1000px;max-width:100%"></article><script type="module">
import * as api from '/api.js'; import {DocImages} from '/doc-images.js';
api.configure({storage:localStorage}); window.revoked=[];
window.images=new DocImages(document.querySelector('#doc'),api.resourceBlob,{createObjectURL:blob=>URL.createObjectURL(blob),revokeObjectURL:url=>{revoked.push(url);URL.revokeObjectURL(url);}});
window.text=${JSON.stringify(text)}; images.show(text,'A','TASK.md','0',false);
document.querySelector('#upload').addEventListener('change',async e=>{const file=e.target.files[0];await api.writeResource('A',file.name,file);const resources=await api.resources('A');images.show(text,'A','TASK.md',JSON.stringify(resources.map(r=>[r.name,r.version])));window.saved=true;});
</script></body></html>`;
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');const name=url.pathname;
 const json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
 if(name==='/')return res.end(html);
 if(name.startsWith('/api/')){
  assert.equal(req.headers.authorization,'Bearer fixture');
  if(name==='/api/projects/A/resources')return json(uploaded?[{name:'stacker-overview.svg',version,size_bytes:svg.length}]:[]);
  if(name.endsWith('/resources/stacker-overview.svg')){
   if(req.method==='PUT'){const bytes=[];for await(const chunk of req)bytes.push(chunk);assert.deepEqual(Buffer.concat(bytes),svg);uploaded=true;version++;return json({name:'stacker-overview.svg',version,size_bytes:svg.length});}
   reads++;if(!uploaded)return res.writeHead(404).end('{}');res.setHeader('Content-Type','image/svg+xml');return res.end(svg);
  }
 }
 const file=path.resolve(root,`.${name}`);if(!file.startsWith(root))return res.writeHead(403).end();
 res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.woff2')?'font/woff2':'application/json');res.end(await readFile(file));
}catch(error){res.writeHead(500).end(String(error));}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,...(process.env.TAKT_CHROMIUM?{executablePath:process.env.TAKT_CHROMIUM}:{})});
const context=await browser.newContext({viewport:{width:1080,height:1000}});const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:')&&!r.url().startsWith('blob:'))foreign++;});
await page.addInitScript(()=>localStorage.setItem('takt.session.v1',JSON.stringify({access:'fixture',refresh:'fixture',login:'fixture',role:'user'})));
try{
 await page.goto(`http://127.0.0.1:${server.address().port}`);await page.waitForFunction(()=>!!window.images);assert.equal(reads,0);assert.equal(await page.locator('#doc img').count(),0);await page.evaluate(()=>images.show(text,'A','TASK.md','0',true));await page.locator('img[data-failed="true"]').waitFor({state:'attached'});assert.equal(await page.locator('img').count(),1);assert.equal(foreign,0);
 await page.locator('#upload').setInputFiles({name:'stacker-overview.svg',mimeType:'image/svg+xml',buffer:svg});await page.waitForFunction(()=>window.saved&&document.querySelector('#doc img')?.naturalWidth>0);
 assert.equal(reads,2);await page.evaluate(()=>{images.show(text+'\n\nУточнение','A','TASK.md',JSON.stringify([['stacker-overview.svg',1]]));});await page.waitForFunction(()=>document.querySelector('#doc img')?.naturalWidth>0);assert.equal(reads,2,'typing must reuse loaded image');assert.equal(await page.locator('#doc img').getAttribute('alt'),'Общая схема');
 const pixels=await page.locator('#doc img').evaluate(image=>{const canvas=document.createElement('canvas');canvas.width=200;canvas.height=120;const c=canvas.getContext('2d');c.fillStyle='white';c.fillRect(0,0,200,120);c.drawImage(image,0,0,200,120);const p=c.getImageData(0,0,200,120).data;let n=0;for(let i=0;i<p.length;i+=4)if(p[i]+p[i+1]+p[i+2]<600)n++;return n;});assert.ok(pixels>50,`rendered pixels:${pixels}`);
 if(process.env.TAKT_RESOURCE_SCREENSHOT)await page.screenshot({path:process.env.TAKT_RESOURCE_SCREENSHOT,fullPage:true});
 // An old in-flight response cannot restore an image after project change.
 await page.evaluate(()=>{window.resolveOld=null;images.read=()=>new Promise(r=>resolveOld=r);images.show(text,'pending','TASK.md','0');images.show('# Другой проект','B','other.md','0');resolveOld(new Blob(['old'],{type:'image/svg+xml'}));});
 assert.equal(await page.locator('#doc img').count(),0);assert.match(await page.locator('#doc').textContent(),/Другой проект/);assert.ok(await page.evaluate(()=>revoked.length>=1));
 await page.evaluate(()=>images.clear());assert.equal(await page.locator('#doc').textContent(),'');assert.equal(foreign,0);assert.deepEqual(errors,[]);
 console.log(`resources browser PASS: hidden preview no GET, text edits reuse GET, authenticated upload, 404→upload invalidation, real SVG pixels(${pixels}), external refusal, stale response and Blob release`);
}catch(error){console.error(errors,await page.locator('body').innerHTML());throw error;}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
