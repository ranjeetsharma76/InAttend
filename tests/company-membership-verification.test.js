import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveAccess} from '../server/access.js';

const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const user={id:'user',company_id:a,role:'employee'};
const req=company=>({get:()=>company});
function fixture(verification){
 return {provider:'sqlite',bootstrapQuery:async()=>[{company_id:b}],verifyCompanyMembership:verification,
  scopedTransaction:async(_identity,fn)=>fn(async()=>[{role:'hr_admin',site_id:null}])};
}

test('company membership hook excludes inactive and unverifiable mirrors',async()=>{
 const db=fixture(async()=>false);
 await assert.rejects(resolveAccess(db,req(b),user),error=>error.status===403);
 assert.deepEqual((await resolveAccess(db,req(a),user)).companies,[a]);
 db.verifyCompanyMembership=async()=>null;
 await assert.rejects(resolveAccess(db,req(b),user),/membership verification is invalid/);
 db.verifyCompanyMembership=async()=>true;
 const access=await resolveAccess(db,req(b),user);
 assert.equal(access.company_id,b);assert.ok(access.permissions.includes('people.read'));
});
