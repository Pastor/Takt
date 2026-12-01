import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const accountURL = new URL('../static/account.js', import.meta.url);
const stored = login => JSON.stringify({login, access:login, refresh:login});
function deferred() { let resolve, reject; const promise = new Promise((yes,no)=>{resolve=yes;reject=no;}); return {promise,resolve,reject}; }
async function fixture() {
  const unique = Math.random();
  const apiURL = new URL(`../static/api.js?import-context=${unique}`, import.meta.url).href;
  const api = await import(apiURL);
  const requests=[], effects=[];
  const storage = {value:stored('a'),getItem(){return this.value;}};
  api.configure({storage,fetch:async(url,options)=>{
    requests.push({url,auth:options.headers.authorization,body:options.body});
    return new Response(JSON.stringify(url.endsWith('/import')?{id:'created',name:'Imported'}:{revision:1}),{status:200});
  }});
  const source = (await readFile(accountURL,'utf8')).replace(/from "(\.\/[^\"]+)"/g,(_,path)=>`from "${path==='./api.js'?apiURL:new URL(path,accountURL).href}"`);
  // Only export private entry points and replace rendering/navigation, never import logic.
  const seam = `\nexport {upload,uploadFile,state}; export function probe(h,d){host=h;dom=d;list=async()=>h.effect('list');openProject=async id=>h.effect('project:'+id);openProjectFiles=async id=>h.effect('files:'+id);openFile=async(id,name)=>{state.picked=name;await h.beforeOpenFile?.();h.effect('file:'+id+'/'+name);};}`;
  const account = await import(`data:text/javascript;base64,${Buffer.from(source+seam).toString('base64')}`);
  const dom={upload:{value:'selected',files:[]},filepick:{value:'selected',files:[]}};
  const host={say:(...args)=>effects.push(args),effect:value=>effects.push(value)};
  account.probe(host,dom);
  account.state.project={id:'project-a',files:[]}; account.state.file='old.takt';
  const switchTo = login => {storage.value=stored(login);api.configure({storage});};
  return {api,account,requests,effects,dom,switchTo,host};
}
for (const kind of ['upload','uploadFile']) {
  for (const change of ['identity','roundtrip','project','picked','selection']) {
    test(`${kind}: delayed local read cancels on ${change}`,async()=>{
      const f=await fixture(),read=deferred();
      const file={name:'from-a.takt',size:12,text:()=>read.promise,arrayBuffer:()=>read.promise};
      const input=f.dom[kind==='upload'?'upload':'filepick'];input.files=[file];
      const pending=f.account[kind](file);
      if(change==='identity')f.switchTo('b');
      if(change==='roundtrip'){f.switchTo('b');f.switchTo('a');}
      if(change==='project')f.account.state.project={id:'project-b',files:[]};
      if(change==='picked')f.account.state.picked='other.takt';
      if(change==='selection'){input.files=[{name:'new.takt'}];input.value='new selection';}
      read.resolve(kind==='upload'?new ArrayBuffer(1):'start FromA;');await pending;
      assert.equal(f.requests.length,0,'no modifying request in a newer context');
      assert.deepEqual(f.effects,[],'no old notices or navigation');
      assert.equal(input.value,change==='selection'?'new selection':'selected','old finally leaves input alone');
    });
  }
  test(`${kind}: same context imports successfully`,async()=>{
    const f=await fixture();const file={name:'from-a.takt',size:12,text:async()=>'start FromA;',arrayBuffer:async()=>new ArrayBuffer(1)};
    const input=f.dom[kind==='upload'?'upload':'filepick']; input.files=[file];
    await f.account[kind](file);
    assert.equal(f.requests.length,1);assert.equal(f.requests[0].auth,'Bearer a');
    assert.ok(f.effects.includes(kind==='upload'?'project:created':'file:project-a/from-a.takt'));
    assert.equal(input.value,'');
  });
}
for (const kind of ['upload','uploadFile']) {
  test(`${kind}: stale local read failure leaves new UI/input alone`,async()=>{
    const f=await fixture(),read=deferred();
    const file={name:'old.takt',size:12,text:()=>read.promise,arrayBuffer:()=>read.promise};
    const input=f.dom[kind==='upload'?'upload':'filepick'];input.files=[file];
    const pending=f.account[kind](file);f.switchTo('b');input.value='new selection';
    read.reject(new Error('old file read failed'));await pending;
    assert.deepEqual(f.requests,[]);assert.deepEqual(f.effects,[]);assert.equal(input.value,'new selection');
  });
}
test('file import: swallowed stale openFile completion cannot announce success in B',async()=>{
  const f=await fixture();
  const file={name:'from-a.takt',size:12,text:async()=>'start FromA;'};
  f.dom.filepick.files=[file];
  f.host.beforeOpenFile=async()=>{f.switchTo('b');f.account.state.project={id:'project-b',files:[]};};
  await f.account.uploadFile(file);
  assert.equal(f.requests.length,1,'only original write under A');
  assert.equal(f.requests[0].auth,'Bearer a');
  assert.ok(!f.effects.some(x=>Array.isArray(x)&&x[1]==='ok'),'old success never reaches B');
});
for(const change of ['identity','roundtrip','buffer','file','selection','none']) {
  test(`scenario local import: ${change}`,async()=>{
    const f=await fixture(),read=deferred();
    const state={running:false,scenario:'B buffer',file:'before.takt',scenarioPanel:{invalidate(){},refuse(){assert.fail('stale error');}}};
    const input={files:[{text:()=>read.promise}],value:'selected'};
    const source=await readFile(new URL('../static/app.js',import.meta.url),'utf8');
    const body=source.slice(source.indexOf('async function importScenario('),source.indexOf('/** Запись начинается',source.indexOf('async function importScenario(')));
    const context=vm.createContext({api:f.api,account:{hasProject:()=>false},state,dom:{budget:{}},readSteps:()=>[],updateScenario:text=>{state.scenario=text;},resetRun(){}});
    vm.runInContext(body,context);
    const pending=context.importScenario({currentTarget:input});
    if(change==='identity')f.switchTo('b');
    if(change==='roundtrip'){f.switchTo('b');f.switchTo('a');}
    if(change==='buffer')state.scenario='new buffer';
    if(change==='file')state.file='new.takt';
    if(change==='selection'){input.files=[{}];input.value='new selection';}
    read.resolve('A scenario');await pending;
    assert.equal(state.scenario,change==='none'?'A scenario':change==='buffer'?'new buffer':'B buffer');
    if(change==='selection')assert.equal(input.value,'new selection');
  });
}
