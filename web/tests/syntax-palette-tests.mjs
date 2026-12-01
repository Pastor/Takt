import test from 'node:test';
import assert from 'node:assert/strict';
import { SyntaxPalette, normalizePalette } from '../static/syntax-palette.js';

test('palette defaults and account reads discard stale responses and local edits win', async () => {
  assert.equal(normalizePalette(), 'c');
  for (const value of [null, '', 'C', 'invalid', {}, 3]) assert.equal(normalizePalette(value), 'c');
  for (const value of ['a', 'b', 'c']) assert.equal(normalizePalette(value), value);
  const pending = [];
  const writes = [];
  const painted = [];
  let account = null;
  const palette = new SyntaxPalette({
    signed: () => account !== null,
    read: () => new Promise(resolve => pending.push(resolve)),
    write: async value => { writes.push([account, value]); return { syntax_palette: value }; },
    paint: value => painted.push(value),
  });
  await palette.accountChanged();
  assert.equal(palette.value, 'c');
  await palette.choose('a');
  assert.equal(palette.value, 'c', 'anonymous stays separate C');
  assert.deepEqual(writes, []);
  account = 'one';
  const first = palette.accountChanged();
  assert.equal(palette.value, 'c');
  await palette.choose('a');
  pending.shift()({ syntax_palette: 'b' });
  await first;
  assert.equal(palette.value, 'a', 'late read cannot undo choice');
  const old = palette.accountChanged();
  account = 'two';
  const next = palette.accountChanged();
  pending.shift()({ syntax_palette: 'a' });
  await old;
  assert.equal(palette.value, 'c');
  pending.shift()({ syntax_palette: 'b' });
  await next;
  assert.equal(palette.value, 'b');
  account = null;
  await palette.accountChanged();
  assert.equal(palette.value, 'c');
  assert.deepEqual(writes, [['one', 'a']]);
});

test('palette serializes rapid choices and ignores old queued writes after logout', async () => {
  const pending = [];
  const writes = [];
  const palette = new SyntaxPalette({ signed: () => true, read: async () => ({}), paint: () => {},
    write: value => { writes.push(value); return new Promise(resolve => pending.push(resolve)); },
  });
  await palette.accountChanged();
  const a = palette.choose('a');
  await Promise.resolve();
  const b = palette.choose('b');
  assert.equal(palette.value, 'b');
  assert.deepEqual(writes, ['a']);
  await palette.accountChanged();
  pending.shift()({});
  await Promise.all([a, b]);
  assert.deepEqual(writes, ['a']);
  assert.equal(palette.value, 'c');
});

test('an old 401 or refresh cannot retry a write as the next account', async () => {
  const api = await import('../static/api.js?palette-api-tests');
  let saved = JSON.stringify({ access: 'one', refresh: 'refresh-one', login: 'one' });
  const storage = { getItem: () => saved, setItem: (_, value) => { saved = value; }, removeItem: () => { saved = null; } };
  const pending = [];
  const requests = [];
  api.configure({ storage, fetch: (url, options) => {
    requests.push({ url, options });
    return new Promise(resolve => pending.push(resolve));
  } });
  const old = api.saveSyntaxPalette('a').catch(error => error);
  saved = JSON.stringify({ access: 'two', refresh: 'refresh-two', login: 'two' });
  api.configure({ storage });
  pending.shift()(new Response('{}', { status: 401 }));
  assert.equal((await old).status, 401);
  assert.equal(requests.length, 1, 'no refresh/retry under next account');
  assert.equal(api.who().login, 'two');

  const read = api.syntaxPalette().catch(error => error);
  pending.shift()(new Response('{}', { status: 401 }));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(requests.at(-1).url, /api\/token$/);
  saved = null;
  api.configure({ storage });
  pending.shift()(new Response(JSON.stringify({ access_token: 'stale', refresh_token: 'stale' }), { status: 200 }));
  await read;
  assert.equal(api.who(), null, 'late renewal never resurrects logged out account');
});

test('shared contract is packaged exactly and renderer handles modifiers and older payloads', async () => {
  const { readFile } = await import('node:fs/promises');
  const { SYNTAX } = await import('../static/syntax-colors.js');
  const { spans } = await import('../static/bridge.js');
  const { tokenRole } = await import('../static/editor.js');
  const canonical = JSON.parse(await readFile(new URL('../../editor/syntax-palettes.json', import.meta.url)));
  assert.equal(SYNTAX.default, 'c');
  for (const palette of SYNTAX.palettes) {
    const source = canonical.palettes.find(item => item.id === palette.id);
    assert.deepEqual(palette.light, source.light);
    assert.deepEqual(palette.dark, source.dark);
    assert.equal(palette.note, undefined);
  }
  const marks = spans({ token_types: SYNTAX.tokenTypes,
    data: [0,0,1,1,0, 0,1,1,1,2, 0,1,1,1,6, 0,1,1,10,1, 0,1,1,4,0, 0,1,1,1,1024] });
  assert.deepEqual(marks.map(tokenRole), ['variable', 'constant', 'port', 'parameter', 'constant', 'variable']);
  assert.deepEqual(spans({token_types:['variable'], data:[0,0,3,0,0]}), [{line:0,column:0,length:3,type:'variable'}]);
});

test('a late login response cannot restore an account after logout', async () => {
  const api = await import('../static/api.js?palette-login-tests');
  let resolve;
  api.configure({fetch: () => new Promise(done => {resolve = done;})});
  const login = api.signIn('local-user','local-password').catch(error => error);
  await api.signOut();
  resolve(new Response(JSON.stringify({access_token:'old',refresh_token:'old'}),{status:200}));
  assert.equal((await login).key,'api.sessionChanged');
  assert.equal(api.who(),null);
});
