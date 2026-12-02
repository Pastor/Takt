// Настоящие ProjectMedia/GifViewer и GIF worker; loopback API не читает пользовательский профиль.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.TAKT_PLAYWRIGHT_PATH||'playwright');
const root=fileURLToPath(new URL('../static/',import.meta.url));
const gif=await readFile(new URL('./data/gif/disposal.gif',import.meta.url));
const metadata={version:1,examples:[{name:'Подпись пользователя',scenario:'run.json',views:[{name:'Моя карта',file:'arbitrary.gif'},{name:'Мой чертёж',file:'file.gif'}]},{name:'Без GIF',views:[]}]};
const other={version:1,examples:[{name:'Подпись пользователя',views:[{name:'Другой вид',file:'different.gif'}]}]};
const html='<!doctype html><html><body><main class="work"><button id="anchor">Anchor</button></main><script type="module">import * as api from "/api.js";import {ProjectMedia} from "/project-media.js";import * as i18n from "/i18n.js";await i18n.load("ru");api.configure({storage:localStorage});window.panel=new ProjectMedia(document.querySelector("#anchor"));panel.setProject({id:"A",files:[{name:"file.gif",kind:"gif"}]},"owner");</script></body></html>';
const server=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');const name=url.pathname;
 const json=data=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));};
 if(name==='/')return res.end(html);
 if(name.endsWith('/actions'))return json({metadata:name.includes('/B/')?other:metadata,version:1});
 if(name.endsWith('/media'))return json([{name:name.includes('/B/')?'different.gif':'arbitrary.gif',width:3,height:3,frames:4,version:1}]);
 if(name.includes('/media/')){res.setHeader('Content-Type','image/gif');return res.end(gif);}
 if(name.endsWith('/files/file.gif'))return json({name:'file.gif',kind:'gif',encoding:'base64',text:gif.toString('base64')});
 const file=path.resolve(root,`.${name}`);if(!file.startsWith(root))return res.writeHead(403).end();
 res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.json')?'application/json':'application/octet-stream');res.end(await readFile(file));
}catch(error){res.writeHead(404).end(String(error));}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,...(process.env.TAKT_CHROMIUM?{executablePath:process.env.TAKT_CHROMIUM}:{})});
const context=await browser.newContext();const page=await context.newPage();const errors=[];page.on('pageerror',error=>errors.push(String(error)));
await page.addInitScript(()=>localStorage.setItem('takt.session.v1',JSON.stringify({access:'fixture',refresh:'fixture',login:'fixture',role:'user'})));
const scenario=()=>page.locator('[data-field="scenario"]');const style=()=>page.locator('[data-field="style"]');
const open=async()=>{await page.locator('.icon-btn').first().click();await scenario().locator('option').nth(1).waitFor({state:'attached'});};
const ready=()=>page.waitForFunction(()=>window.panel.viewer.clock!==null&&window.panel.viewer.clock!==undefined);
const paused=async()=>{assert.deepEqual(await page.evaluate(()=>({playing:panel.viewer.clock.playing,index:panel.viewer.clock.index})),{playing:false,index:0});};
try{
 await page.goto(`http://127.0.0.1:${server.address().port}`);await page.waitForFunction(()=>!!window.panel);await open();
 assert.equal(await style().isDisabled(),true);assert.equal(await scenario().inputValue(),'');
 await scenario().selectOption('0');await ready();await paused();
 assert.deepEqual(await style().locator('option').allTextContents(),['Моя карта','Мой чертёж']);
 assert.match(await page.locator('[data-field="scenario-file"]').textContent(),/run.json/);
 const speeds=page.locator('.gif-toolbar select');assert.deepEqual(await speeds.locator('option').allTextContents(),['0.01×','0.025×','0.05×','0.1×','0.25×','0.5×','1×','1.5×','2×']);
 await speeds.selectOption('0.01');assert.equal(await page.evaluate(()=>panel.viewer.clock.speed),0.01);
 // The image remains at its first frame until an explicit Play.
 await page.waitForTimeout(180);await paused();
 await page.locator('.gif-toolbar button').first().click();assert.equal(await page.evaluate(()=>panel.viewer.clock.playing),true);
 await page.locator('.gif-toolbar button').first().click();assert.equal(await page.evaluate(()=>panel.viewer.clock.playing),false);
 await speeds.selectOption('0.05');await style().selectOption('file.gif');await ready();await paused();assert.equal(await speeds.inputValue(),'0.05');
 assert.equal(await page.evaluate(()=>panel.selected.source),true);
 await page.reload();await page.waitForFunction(()=>!!window.panel);await open();assert.equal(await style().isDisabled(),true);
 await scenario().selectOption('0');await ready();await paused();assert.equal(await speeds.inputValue(),'0.05');
 await scenario().selectOption('1');assert.equal(await style().isDisabled(),true);assert.equal(await page.locator('.gif-toolbar').isVisible(),false);
 await scenario().selectOption('0');await ready();
 await page.evaluate(()=>panel.setProject({id:'B',files:[]},'owner'));await open();assert.equal(await scenario().inputValue(),'');assert.equal(await style().isDisabled(),true);
 await scenario().selectOption('0');await ready();await paused();assert.deepEqual(await style().locator('option').allTextContents(),['Другой вид']);assert.equal(await page.evaluate(()=>panel.selected.name),'different.gif');
 assert.equal(await speeds.inputValue(),'0.05');assert.deepEqual(errors,[]);
 console.log('actions browser PASS: labels, optional GIF/scenario, dependent menus, both storage paths, nine speeds, persistence, paused selection, cross-project reset');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
