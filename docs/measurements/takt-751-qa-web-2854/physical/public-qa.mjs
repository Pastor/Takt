import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)(process.env.TAKT_PLAYWRIGHT_PATH);
const sessionRaw=await readFile('/private/tmp/takt-2854-qa-web/session.json','utf8');
const browser=await chromium.launch({headless:true,executablePath:process.env.TAKT_CHROMIUM});
const source='out first: u8 at 0x100;\nout second: u8 at 0x100;\nstart S { always { first := 1; second := 2; } }';
const qaSession=JSON.parse(sessionRaw);
async function api(path,method='GET',body,status=200){const r=await fetch('https://pastor.axatel.ru/takt/api/'+path,{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+qaSession.access},...(body?{body:JSON.stringify(body)}:{})});assert.equal(r.status,status);console.log('API',method,path,r.status);return r.status===204?null:r.json();}
const project=await api('projects','POST',{name:'QA2854physical'},201);
await api(`projects/${project.id}/files/model.takt`,'PUT',{text:source});
await api(`projects/${project.id}/files/QA2854physical.takt-map`,'PUT',{text:'// Address declarations from model are used.\n'});
await api(`projects/${project.id}`,'PATCH',{main_file:'model.takt'});
try {
 const page=await browser.newPage({locale:'ru-RU',viewport:{width:1440,height:1000}});
 await page.addInitScript(session=>{localStorage.setItem('takt.session.v1',session);localStorage.setItem('takt.lang','ru');},sessionRaw);
 page.on('response',r=>console.log('NET',r.status(),r.url().split('?')[0]));
 await page.goto('https://pastor.axatel.ru/takt/');await page.waitForFunction(()=>document.querySelector('#version')?.textContent.includes('0.19.0'));
 const results=await page.evaluate(async source=>{
 const {Bridge}=await import('/takt/b/9a5a3363b438/bridge.js');const b=await Bridge.load('/takt/wasm/0.65.0/takt.wasm');b.lang='ru';
 const rows=[];const check=(name,src,target,args='',files={})=>rows.push({name,target,result:b.compile(target,args,src,'physical.takt',files)});
 for(const target of ['c-hal','st-at','sv-mmio']){
 check('exact',source,target);
 const bits='out first: bit at 0x100:1; out second: bit at 0x100:2; in reader: bit at 0x100:1; in another: bit at 0x100:1; start S { always { first := reader; second := another; } }';
 check('disjoint-readers',bits,target);check('bit-overlap',bits.replace('second: bit at 0x100:2','second: bit at 0x100:1'),target);
 const wide='out wide: u16 at 0x100; out flag: bit at 0x100:12; start S { always { wide := 1; flag := true; } }';check('wide-bit',wide,target);
 const mapped='out first: u8 at 0x100; out second: u8; address second = 0x200; start S { always { first := 1; second := 2; } }';
 check('map-create',mapped,target,'--address-map ports.map',{'ports.map':'second = 0x100;'});
 check('map-remove',mapped.replace('address second = 0x200','address second = 0x100'),target,'--address-map ports.map',{'ports.map':'second = 0x200;'});
 check('unresolved','out first: u8 at 0; out second: u8; address second = UNRESOLVED; start S { always { first := 1; second := 2; } }',target);
 const inst='model A { out port: u8 at 0x100; start S { always { port := 1; } } } model B { out port: u8 at 0x100; start S { always { port := 2; } } } start Main = A | B;';
 check('instances',inst,target);check('repeated',inst.replace('A | B','A | A'),target);
 }
 check('byte-partial','out wide: u32 at 0x100; out narrow: u8 at 0x103; start S { always { wide := 1; narrow := 2; } }','c-hal');
 check('nonaddress',source,'c');
 return {version:b.version(),diagnostics:b.diagnostics(source),rows};
 },source);
 await writeFile(process.env.TAKT_UI_ARTIFACTS+'/results.json',JSON.stringify(results,null,2));
 assert.equal(results.version.takt_lang,'0.65.0');
 for(const {name,target,result} of results.rows){const text=JSON.stringify(result);if(['disjoint-readers','map-remove','nonaddress'].includes(name))assert.equal(result.ok,true,name+target+text);else{assert.equal(result.ok,false,name+target+text);if(name==='unresolved')assert.doesNotMatch(text,/SE-139/);else assert.match(text,/SE-139/);}}
 const ds=results.diagnostics.diagnostics.filter(x=>x.code==='SE-139');assert.equal(ds.length,2);assert.deepEqual(ds.map(x=>x.range.start_line),[0,1]);
 await page.waitForFunction(()=>document.querySelector('#editor')?.getAttribute('contenteditable')==='true');await page.evaluate(async id=>{const account=await import('/takt/b/9a5a3363b438/account.js');await account.adopt({id,name:'QA2854physical'});},project.id);await page.locator('#editor').fill(source);
 await page.locator('#target').evaluate(n=>{n.value='c-hal';n.dispatchEvent(new Event('change'));});
 await page.screenshot({path:process.env.TAKT_UI_ARTIFACTS+'/before-wait.png'});console.log('UISTATE',await page.evaluate(()=>({editor:document.querySelector('#editor').textContent,target:document.querySelector('#target').value,diagnostics:document.querySelector('#diagnostics').textContent,say:document.querySelector('#say').textContent})));await page.waitForFunction(()=>document.querySelector('#diagnostics')?.textContent.includes('SE-139'));
 const diag=await page.locator('#diagnostics').textContent();assert.match(diag,/first/);assert.match(diag,/second/);assert.match(diag,/0x100|256/);
 await page.screenshot({path:process.env.TAKT_UI_ARTIFACTS+'/overlap-1440.png'});
 await page.setViewportSize({width:375,height:1000});await page.locator('button[data-mode="diag"]').click();await page.screenshot({path:process.env.TAKT_UI_ARTIFACTS+'/overlap-375.png'});
 console.log('PASS physical: 29 actual compile cases, 2 editor declaration ranges, UI diagnostics 1440/375');
}finally{await browser.close();await api(`projects/${project.id}`,'DELETE',null,204);}
