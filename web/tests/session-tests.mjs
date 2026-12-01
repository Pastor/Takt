import test from 'node:test';
import assert from 'node:assert/strict';

function stored(login) { return JSON.stringify({login,role:'user',access:`access-${login}`,refresh:`refresh-${login}`}); }
function memory(value) { return {value,getItem(){return this.value;},setItem(_,value){this.value=value;},removeItem(){this.value=null;}}; }

test('late successful project/list/write responses cannot resume the previous session', async()=>{
  const api=await import('../static/api.js?session-stale');
  const storage=memory(stored('a')), pending=[], requests=[];
  api.configure({storage,fetch:(url,options)=>{requests.push({url,options});return new Promise(resolve=>pending.push(resolve));}});
  const old=[api.projects(),api.project('project-a'),api.write('project-a','a.takt','old',1)].map(p=>p.then(()=>assert.fail('stale success escaped'),error=>assert.equal(error.key,'api.sessionChanged')));
  storage.value=stored('b');api.configure({storage});
  for(const resolve of pending)resolve(new Response('{}',{status:200}));
  await Promise.all(old);
  assert.equal(requests.length,3,'no follow-up writes as B');
  assert.ok(requests.every(x=>x.options.headers.authorization==='Bearer access-a'));
});

test('idempotent configure does not invalidate in-flight work or notify subscribers',async()=>{
  const api=await import('../static/api.js?session-idempotent');
  const storage=memory(stored('a')); let resolve, notices=0;
  api.configure({storage,fetch:()=>new Promise(done=>{resolve=done;})});
  const unsubscribe=api.onSessionChange(()=>notices++);
  const read=api.projects(); api.configure({storage});
  resolve(new Response('[]',{status:200}));
  assert.deepEqual(await read,[]);assert.equal(notices,0);
  storage.value=stored('b');api.configure({storage});assert.equal(notices,1);
  unsubscribe();
});

test('session changes while decoding a body invalidate project/import/archive results',async()=>{
  for(const kind of ['project','import','archive']) {
    const api=await import(`../static/api.js?decode-${kind}`),storage=memory(stored('a'));
    let resolve;
    api.configure({storage,fetch:async()=>({ok:true,status:200,json:()=>new Promise(done=>{resolve=done;}),arrayBuffer:()=>new Promise(done=>{resolve=done;})})});
    const read=(kind==='project'?api.project('a'):kind==='import'?api.importArchive(new Uint8Array()):api.archive('a')).catch(error=>error);
    await new Promise(done=>setImmediate(done));storage.value=stored('b');api.configure({storage});resolve({});
    assert.equal((await read).key,'api.sessionChanged',kind);
  }
});

test('stale 204, 401 and revision conflicts cannot change the new account UI',async()=>{
  for (const status of [204,401,409]) {
    const api=await import(`../static/api.js?status-${status}`),storage=memory(stored('a'));let resolve;
    api.configure({storage,fetch:()=>new Promise(done=>{resolve=done;})});
    const write=api.write('a','m.takt','source',1).catch(error=>error);
    storage.value=stored('b');api.configure({storage});
    resolve(new Response(status===204?null:JSON.stringify({error:'revision_conflict',revision:2}),{status}));
    const result=await write;
    assert.equal(result.key,'api.sessionChanged');
    assert.notEqual(result.code,'revision_conflict');
    assert.equal(api.who().login,'b');
  }
});
