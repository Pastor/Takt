// Full local client, real GIF worker and canvas. API fixture supplies a project;
// server-side persistence/permissions are independently covered by tests/gif.rs.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const require=createRequire(import.meta.url);
const { chromium }=require(process.env.TAKT_PLAYWRIGHT_PATH || 'playwright');
const root=path.resolve(fileURLToPath(new URL('../static/',import.meta.url)));
const wasm=process.argv[2];assert.ok(wasm,'pass fresh core WASM');
const gifPath=process.argv[3] || fileURLToPath(new URL('./data/gif/disposal.gif',import.meta.url));
const gif=await readFile(gifPath), source='model Demo { start Idle {} }\nstart Main = Demo;';
const metadata={id:'gif-demo',name:'GifDemo',level:'edit',revision:1,main_file:'model.takt',files:[{name:'model.takt',kind:'takt'},{name:'movie.gif',kind:'gif'},{name:'broken.gif',kind:'gif'},{name:'readme.md',kind:'markdown'}]};
const server=createServer(async(req,res)=>{try{
 const name=new URL(req.url,'http://localhost').pathname;
 const json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
 if(name==='/version.json')return json({wasm:'/takt.wasm'});
 if(name==='/takt.wasm'){res.setHeader('Content-Type','application/wasm');return res.end(await readFile(wasm));}
 if(name==='/api/projects/gif-demo')return json(metadata);
 if(name.startsWith('/api/projects/gif-demo/files/')){
  const file=name.split('/').at(-1);return json({name:file,kind:file.endsWith('.gif')?'gif':'takt',text:file==='movie.gif'?gif.toString('base64'):file==='broken.gif'?'AA==':file==='readme.md'?'# Explanation':source,...(file.endsWith('.gif')?{encoding:'base64'}:{}),revision:1});
 }
 if(name.startsWith('/api/'))return json(name.endsWith('/me')?{login:'gif-local',role:'user',has_password:true,used_bytes:0,quota_bytes:268435456}:[]);
 const file=path.resolve(root,`.${name==='/'?'/index.html':name}`);if(!file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
 res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.html')?'text/html':file.endsWith('.json')?'application/json':'application/octet-stream');res.end(await readFile(file));
}catch{res.writeHead(404).end();}});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
const browser=await chromium.launch({headless:true,...(process.env.TAKT_CHROMIUM?{executablePath:process.env.TAKT_CHROMIUM}:{})});
const out=process.env.TAKT_UI_ARTIFACTS || '/tmp/takt793-ui';await mkdir(out,{recursive:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1000}}), errors=[];page.on('pageerror',e=>{errors.push(String(e));console.log('pageerror',String(e));});
 page.on('console',m=>{if(m.type()==='error')console.log('console',m.text())});
 await page.addInitScript(()=>{localStorage.setItem('takt.session.v1',JSON.stringify({access:'local',refresh:'local',login:'gif-local',role:'user'}));localStorage.setItem('takt.lang','ru');});
 await page.goto(`http://127.0.0.1:${server.address().port}/`);try { await page.waitForFunction(()=>document.querySelector('#editor')?.contentEditable==='true',null,{timeout:10000}); } catch(error) {console.log(await page.locator('#say').textContent());await page.screenshot({path:path.join(out,'failure.png')});throw error;}
 await page.evaluate(async()=>{const account=await import('/account.js');await account.adopt({id:'gif-demo',name:'GifDemo'});});
 await page.locator('#tree [data-file="movie.gif"]').click();
 const toolbar=page.locator('.gif-toolbar');await toolbar.waitFor({state:'visible'});
 const image=page.locator('.gif-viewer canvas');assert.ok(await image.isVisible());
 const initial=await toolbar.boundingBox(), initialArea=await page.locator('.gif-viewer').boundingBox();
 assert.ok(initial.y+initial.height>=initialArea.y+initialArea.height-16,'toolbar starts at bottom');
 for(const button of await toolbar.locator('button').all()) {assert.ok(await button.getAttribute('data-tip'));assert.ok(await button.getAttribute('aria-label'));assert.equal(await button.textContent(),'');}
 await toolbar.locator('button').first().hover();await page.waitForFunction(()=>document.querySelector('[role=tooltip]')?.textContent || document.querySelector('.tip')?.textContent);

 assert.equal(await page.locator('#openfilename').textContent(),'movie.gif');
 const pause=toolbar.locator('button[aria-label="Пауза"]');await pause.click();
 const pixel=()=>image.evaluate(canvas=>Array.from(canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data));
 const paused=await pixel();await page.waitForTimeout(220);assert.deepEqual(await pixel(),paused);
 await toolbar.locator('select').selectOption('2');
 await toolbar.locator('button[aria-label="Воспроизвести"]').click();await toolbar.locator('button[aria-label="Пауза"]').waitFor();
 await toolbar.locator('button[aria-label="Сбросить к первому кадру"]').click();assert.ok(await toolbar.locator('button[aria-label="Воспроизвести"]').isVisible());
 const first=await pixel();await toolbar.locator('button[aria-label="Воспроизвести сначала"]').click();await toolbar.locator('button[aria-label="Пауза"]').click();
 // Existing tool-grip/docking behaviour; stays within the view on release.
 const box=await toolbar.boundingBox(), area=await page.locator('.gif-viewer').boundingBox();
 const grip=await toolbar.locator('.tool-grip').boundingBox();await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);await page.mouse.down();await page.mouse.move(area.x+area.width-20,area.y+20);await page.mouse.up();
 let moved=await toolbar.boundingBox();assert.ok(moved.y<box.y);assert.ok(moved.x>=area.x&&moved.x+moved.width<=area.x+area.width+1);
 await page.screenshot({path:path.join(out,'gif-1440.png')});
 await page.setViewportSize({width:375,height:812});
 // Switch source tab on the existing narrow layout when it is available.
 const sourceTab=page.locator('button[data-mode="source"]');if(await sourceTab.isVisible())await sourceTab.click();
 moved=await toolbar.boundingBox();const narrow=await page.locator('.gif-viewer').boundingBox();assert.ok(moved&&narrow);assert.ok(moved.x>=narrow.x-1&&moved.x+moved.width<=narrow.x+narrow.width+1);
 await page.screenshot({path:path.join(out,'gif-375.png')});
 await page.setViewportSize({width:1440,height:1000});
 await page.locator('#tree [data-file="model.takt"]').click();assert.equal(await toolbar.isVisible(),false);await page.locator('#editor').waitFor({state:'visible'});
 await page.locator('#tree [data-file="broken.gif"]').click();await page.waitForFunction(()=>document.querySelector('.gif-message')?.textContent.includes('Не удалось'));
 assert.equal(await toolbar.isVisible(),false);
 await page.locator('#tree [data-file="readme.md"]').click();await page.locator('#editor').waitFor({state:'visible'});assert.equal(await page.locator('.gif-viewer').isVisible(),false);
 assert.deepEqual(errors,[]);console.log(JSON.stringify({bytes:gif.length,firstFramePixels:first.length,controls:true,docking:true,narrow:true,error:true,selection:true,pageErrors:errors}));
 // Native browser independent compositor comparison for all disposal methods.
 for(const name of ['disposal','opaque-disposal','background']){
  const parity=await page.evaluate(async encoded=>{
   const {decodeGif,GifCanvas}=await import('/gif.js');
   const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)), gif=decodeGif(bytes);
   const decoder=new ImageDecoder({data:bytes,type:'image/gif'});await decoder.tracks.ready;
   const actual=document.createElement('canvas'), renderer=new GifCanvas(actual,gif);renderer.reset();
   const expected=document.createElement('canvas');expected.width=gif.width;expected.height=gif.height;
   for(let i=0;i<gif.frames.length;i++){
    renderer.draw(i); const {image}=await decoder.decode({frameIndex:i});const ctx=expected.getContext('2d');ctx.clearRect(0,0,gif.width,gif.height);ctx.drawImage(image,0,0);image.close();
    const a=actual.getContext('2d').getImageData(0,0,gif.width,gif.height).data,b=ctx.getImageData(0,0,gif.width,gif.height).data;
    for(let n=0;n<a.length;n++)if(a[n]!==b[n]){decoder.close();return {frame:i,pixel:n,actual:a[n],expected:b[n]};}
   }
   decoder.close();return null;
  },(await readFile(new URL(`./data/gif/${name}.gif`,import.meta.url))).toString('base64'));
  assert.equal(parity,null,`${name} native compositor parity: ${JSON.stringify(parity)}`);
 }

}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
