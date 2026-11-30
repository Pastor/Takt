// Границы сверяются по JSON-срезам, без числового округления в тесте.
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateValue } from '../static/scenario-values.js';
const t = (key, params = {}) => `${key} ${JSON.stringify(params)}`;
const wide = {name:'wide',type:'u64',kind:'integer',min:'0',max:'18446744073709551615'};
const signed = {...wide,name:'signed',min:'-9223372036854775808',max:'9223372036854775807'};
const mode = {name:'mode',kind:'enum',variants:[{name:'Off',value:'0'},{name:'On',value:'3'}]};
test('scenario values: exact u64/i64 bounds and malformed values',()=>{
 for(const value of ['0','9007199254740993','18446744073709551615']) validateValue(wide,value,t);
 for(const value of ['-1','18446744073709551616','1.5','1e3','null','"x"']) assert.throws(()=>validateValue(wide,value,t));
 for(const value of ['-9223372036854775808','9223372036854775807']) validateValue(signed,value,t);
 for(const value of ['-9223372036854775809','9223372036854775808']) assert.throws(()=>validateValue(signed,value,t));
 validateValue(mode,'3',t);
 for(const value of ['2','"On"','{']) assert.throws(()=>validateValue(mode,value,t));
});
test('scenario values: nested arrays/structures validate all leaves',()=>{
 const array = {name:'data',kind:'composite',array_len:2,children:[wide,signed]};
 const packet = {name:'packet',kind:'composite',children:[array,mode]};
 validateValue(packet,'{"data":[18446744073709551615,-9223372036854775808],"mode":3}',t);
 for(const value of ['{"data":[18446744073709551616,0],"mode":3}','{"data":[0],"mode":3}','{"data":[0,0],"mode":2}','{"data":[0,0],"mode":3,"extra":1}']) assert.throws(()=>validateValue(packet,value,t));
});
