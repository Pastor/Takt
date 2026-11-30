import assert from 'node:assert/strict';
import { compileStop, matchesStop, pathKey } from '../static/debug-stop.js';
const root = { path: [], states: ['A','B'] };
const left = { path: [{owner:'Main',step:1,model:'E'}], states: ['A','B'] };
const right = { path: [{owner:'Main',step:2,model:'E'}], states: ['A','B'] };
const fields = [
 {id:'1:n',name:'E[1]::n',edit_value:'9007199254740993',condition_field:{name:'@1:n',kind:'integer',min:'0',max:'18446744073709551615'}},
 {id:'1:b',edit_value:'true',condition_field:{name:'@1:b',kind:'bool'}},
 {id:'1:d',edit_value:'0.000001',condition_field:{name:'@1:d',kind:'duration'}},
 {id:'1:e',edit_value:'2',condition_field:{name:'@1:e',kind:'enum',variants:[{name:'Ready',value:'2'}]}},
 {id:'1:f',edit_value:'0.125',condition_field:{name:'@1:f',kind:'float'}},
 {id:'1:bit',edit_value:'1',condition_field:{name:'@1:bit',kind:'bit'}},
 {id:'1:q',edit_value:'-0.5',condition_field:{name:'@1:q',kind:'fixed',m:4,n:4}},
];
const spec = {instance:pathKey(right.path),state:'B',signal:'1:n',op:'=',literal:'9007199254740993'};
const stop = compileStop(spec,[root,left,right],fields);
assert.equal(matchesStop(stop,[{path:left.path,state:'B'},{path:right.path,state:'A'}],fields),false,'имя состояния не подменяет адрес');
assert.equal(matchesStop(stop,[{path:left.path,state:'A'},{path:right.path,state:'B'}],fields),true);
assert.equal(matchesStop(stop,[{path:right.path,state:'B'}],[{...fields[0],edit_value:'9007199254740992'}]),false,'u64 не округляется');
for (const patch of [{state:'Missing'},{signal:'missing'},{op:'eval'},{literal:'bad'},{literal:'1'.repeat(257)}]) assert.throws(()=>compileStop({...spec,...patch},[root,left,right],fields));
for (const [signal,literal] of [['1:b','true'],['1:d','0.000001'],['1:q','-0.5'],['1:e','Ready'],['1:f','0.125'],['1:bit','1']]) {
 const condition=compileStop({...spec,state:'',signal,literal},[root,left,right],fields);
 assert.equal(matchesStop(condition,[],fields),true,signal);
}
assert.throws(()=>compileStop({...spec,signal:'1:b',literal:'true',op:'>'},[root,left,right],fields));
for (const [signal,literal] of [['1:n','18446744073709551616'],['1:d','0.0000001'],['1:q','-9'],['1:e','Missing'],['1:f','Infinity'],['1:bit','2']]) assert.throws(()=>compileStop({...spec,signal,literal},[root,left,right],fields));
const stateOnly=compileStop({...spec,signal:'',literal:''},[root,left,right],fields);
assert.equal(matchesStop(stateOnly,[{path:right.path,state:'B'}],[]),true);
console.log('Условный останов: точные типы, адрес, отказ и отсутствие совпадения: PASS');
