import assert from 'node:assert/strict';
import test from 'node:test';
import {PageDrafts} from '../static/page-drafts.js';

test('page reserve preserves full snapshots without persistent storage or size truncation', () => {
  const reserve = new PageDrafts();
  const record = {project:'p',file:'a.takt',revision:4,source:'// fixture\n'.repeat(9000),
    scenario:'[{"tick":1}]',scenarioFile:'a.json',scenarioRevision:3,
    target:'st',args:'--fsm=table',layout:'{"format":1}',projectName:'Own'};
  reserve.keep('A',record);
  const kept=reserve.load('A','p','a.takt');
  const {savedAt,...body}=kept;
  assert.deepEqual(body,record);
  assert.ok(savedAt>0);
  record.source='changed by caller'; kept.layout='changed by reader';
  assert.notEqual(reserve.load('A','p','a.takt').source,record.source);
  assert.equal(reserve.load('A','p','a.takt').layout,'{"format":1}');
});

test('page reserve requires exact owner/project/file and does not expose A through B', () => {
  const reserve=new PageDrafts();
  reserve.keep('A',{project:'p',file:'a.takt',source:'latest A'});
  for(const owner of ['B',null,undefined,'']) {
    assert.equal(reserve.load(owner,'p','a.takt'),null);
    assert.deepEqual(reserve.list(owner),[]);
    reserve.forget(owner,'p','a.takt');
  }
  assert.equal(reserve.load('A','q','a.takt'),null);
  assert.equal(reserve.load('A','p','b.takt'),null);
  assert.equal(reserve.load('A','p','a.takt').source,'latest A');
  assert.equal(new PageDrafts().pending,false,'reload has no persistence promise');
});

test('page reserve replaces only matching snapshot and retains other files/accounts', () => {
  const reserve=new PageDrafts();
  reserve.keep('A',{project:'p',file:'a',source:'old'});
  reserve.keep('A',{project:'p',file:'b',source:'scenario'});
  reserve.keep('B',{project:'account:B',file:'',source:'personal B'});
  reserve.keep('A',{project:'p',file:'a',source:'last keystroke'});
  assert.equal(reserve.load('A','p','a').source,'last keystroke');
  assert.equal(reserve.list('A').length,2);
  reserve.forget('A','p','a'); reserve.forget('A','p','b');
  assert.equal(reserve.pending,true);
  assert.equal(reserve.load('B','account:B','').source,'personal B');
  reserve.forget('B','account:B','');
  assert.equal(reserve.pending,false);
});
