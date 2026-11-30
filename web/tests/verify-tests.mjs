// Регрессия: браузер обязан иметь явный путь к полному verify-контракту.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Bridge } from '../static/bridge.js';
test('verify is a supported bridge operation carrying model revision', () => {
  const bridge = new Bridge({});
  bridge.call = (operation, request) => ({ operation, request });
  assert.equal(typeof bridge.verify, 'function');
  const response = bridge.verify({ source: 'start A;', revision: 'r1', files: {} });
  assert.equal(response.operation, 'takt_verify');
  assert.equal(response.request.revision, 'r1');
});

import { VerifySession, validReport, sourcePosition } from '../static/verify-panel.js';
const property = status => ({ kind:'ltl', dialect:null, formula: 'G A', status, source: {file:0,start:0,end:1}, reason:null,
  unsupported_atoms:[], boundary:{model_path:[],state:null,abstraction:'control_kripke',atoms:['A'],limitations:['guards_ignored'],data_edge_limit:null},
  counterexample:status==='violated'?{prefix:[],cycle:['A']}:null });
const report = (statuses, summary) => ({schema_version:1,scope:'file',summary,properties:statuses.map(property),excluded_models:[]});

test('all statuses and honest summary, empty selection and incomplete contracts', () => {
  for(const [statuses,summary] of [
    [['proven'],'proven'],[['violated'],'violated'],[[],'incomplete'],
    [['proven','violated','not_checked','unsupported','budget_exhausted'],'incomplete'],
  ]) assert.ok(validReport(report(statuses,summary)));
  for(const broken of [report([],'proven'),report(['not_checked'],'proven'),
    {...report(['proven'],'proven'),schema_version:2},
    {...report(['proven'],'proven'),properties:[{status:'proven'}]},
    {...report(['proven'],'proven'),properties:[{...property('violated'),counterexample:null}]},
    {...report(['proven'],'proven'),scope:'all'},
  ]) assert.equal(validReport(broken),false);
});

test('late replies, concurrent runs, changes to imported files and A-B-A are rejected', () => {
  const session=new VerifySession();
  const a={source:'start A;',filename:'a.takt',files:{'lib.takt':'start L;'}};
  const first=session.begin(a);
  const second=session.begin(a);
  const reply=p=>({revision:p.request.revision,report:report(['proven'],'proven'),nodes:[],filename:a.filename});
  assert.equal(session.accept(first.id,reply(first)),false);
  assert.equal(session.accept(second.id,reply(second)),true);
  const third=session.begin(a);
  assert.equal(session.observe({...a,files:{'lib.takt':'start M;'}}),true);
  session.observe(a);
  assert.equal(session.accept(third.id,reply(third)),false);
  const fourth=session.begin(a);
  assert.equal(session.accept(fourth.id,{...reply(fourth),revision:'old'}),false);
  assert.throws(()=>session.accept(fourth.id,{...reply(fourth),report:{}}));
});

test('source offsets are bytes; editor positions are UTF-16, foreign files unavailable', () => {
  const source='// Я🙂\nstart A;';
  const start=new TextEncoder().encode('// Я🙂\n').length;
  assert.deepEqual(sourcePosition(source,{file:0,start}),{line:1,character:0});
  assert.equal(sourcePosition(source,{file:1,start}),null);
  assert.equal(sourcePosition(source,{file:0,start:1000}),null);
});
