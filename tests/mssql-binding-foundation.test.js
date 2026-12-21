import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectMssqlBindingFoundation} from '../scripts/lib/mssql-binding-foundation.mjs';

test('binding foundation fails closed for missing or ambiguous catalog evidence',async()=>{
 let query='';assert.equal(await inspectMssqlBindingFoundation(async sql=>{query=sql;return [{safe:1}]}),true);
 for(const rows of [[],[{safe:0}],[{safe:null}],[{safe:'1'}],[{safe:1},{safe:1}]])
  assert.equal(await inspectMssqlBindingFoundation(async()=>rows),false);
 assert.equal(await inspectMssqlBindingFoundation(null),false);
 assert.match(query,/m\.is_schema_bound=1/);
 assert.match(query,/i\.is_disabled=0/);
 assert.match(query,/col\.name=N'principal_name'/);
});
