// Контракт complete из web/server/src/oauth/api.rs:514–524: login обязателен.
import assert from 'node:assert/strict';
import * as api from '../../../web/static/api.js';
let value=null;
const storage={getItem:()=>value,setItem:(_,next)=>{value=next;},removeItem:()=>{value=null;}};
api.configure({storage,fetch:async url=>new Response(JSON.stringify(
  url.endsWith('/oauth/complete')
    ? {access_token:'fixture-a',refresh_token:'fixture-refresh-a',login:'account_a',return_to:'/'}
    : {login:'account_a',role:'user',has_password:false}
),{status:200})});
const events=[];
const stop=api.onSessionChange(()=>events.push(api.who()?.login??null));
await api.oauthComplete('fixture-ticket');
assert.deepEqual(events,['account_a'],'complete publishes the final login before account listener runs');
await api.refreshMe();
assert.deepEqual(events,['account_a'],'same-identity /me does not create notification loops');
assert.equal(api.who().login,'account_a');
value=JSON.stringify({access:'fixture-b',refresh:'fixture-refresh-b',login:'account_b',role:'user'});
api.configure({storage});
assert.deepEqual(events,['account_a','account_b'],'listener knows the nonempty previous identity on external switch');
value=null;api.configure({storage});
assert.deepEqual(events,['account_a','account_b',null],'external logout is published');
stop();
console.log('OAuth complete contract: final login, stable refreshMe, external switch/logout — PASS');
