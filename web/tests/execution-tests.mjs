import test from 'node:test';
import assert from 'node:assert/strict';
import { instancesOf, instanceAddress } from '../static/execution.js';

test('порядок: фильтр сохраняет адрес, номер листа и вложения одного экземпляра', () => {
  const batch = step => ({ owner: 'Main', step, model: 'Batch' });
  const read = step => ({ owner: 'Inner', step, model: 'R' });
  const instances = [
    { path: [] }, { path: [batch(1)] }, { path: [batch(1), read(2)] },
    { path: [batch(1), read(3)] }, { path: [batch(2), read(2)] },
  ];
  const found = instancesOf({instances}, {owner:'Inner',instancePath:[batch(1)]});
  assert.equal(found.length, 2);
  assert.equal(instanceAddress(found[0].path), 'Main[1]:Batch/Inner[2]:R');
  assert.equal(instanceAddress(found[1].path), 'Main[1]:Batch/Inner[3]:R');
  assert.equal(instanceAddress([]), '/');
  assert.deepEqual(instancesOf(null,{owner:'Inner'}),[]);
});

test('порядок: композиция на модели открывает тот же лист с владельцем эталона', async () => {
  const { Scheme } = await import('../static/scheme.js');
  const prototype = Scheme.prototype;
  const graph = { sheets: [{ path:'Batch', name:'Batch', implements:{parallel:[]}, implementation_owner:'Implement' }] };
  const receiver = { graph, graphSheet: path => graph.sheets.find(s => s.path === path), compositionSheet: (node,path) => ({owner:node.name,ownerPath:path}) };
  const prefix = [{owner:'Main',step:1,model:'Batch'}];
  assert.deepEqual(prototype.sheetOf.call(receiver,{kind:'model',path:'Batch',instancePath:prefix}), {owner:'Implement',ownerPath:'Batch',title:'Batch',instancePath:prefix});
});
