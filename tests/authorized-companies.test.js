import test from 'node:test';
import assert from 'node:assert/strict';
import {loadAuthorizedCompanies} from '../server/modules/branding/authorizedCompanies.js';

const a='11111111-1111-4111-8111-111111111111';
const b='22222222-2222-4222-8222-222222222222';
test('company switcher reads each authorized company and branding through its own connection',async()=>{
 const seen=[];
 const db={scopedTransaction:async(identity,fn)=>{
  seen.push(identity.company_id);
  return fn(async(sql,args)=>{
   assert.deepEqual(args,[identity.company_id]);
   if(sql.includes('FROM companies'))return [{id:identity.company_id,name:identity.company_id===a?'Zeta':'Alpha'}];
   if(sql.includes('FROM company_settings'))return [{company_id:identity.company_id,data:'{}',updated_at:null}];
   throw Error('Unexpected query');
  });
 }};
 const result=await loadAuthorizedCompanies(db,{company_id:a,companies:[a,b,a]});
 assert.deepEqual(seen,[a,b]);assert.deepEqual(result.map(x=>x.id),[b,a]);
 await assert.rejects(loadAuthorizedCompanies(db,{company_id:a,companies:[b]}),/authorization/);
 const bad={scopedTransaction:async()=>{throw Error('company connection unavailable')}};
 await assert.rejects(loadAuthorizedCompanies(bad,{company_id:a,companies:[a]}),/company connection unavailable/);
});
