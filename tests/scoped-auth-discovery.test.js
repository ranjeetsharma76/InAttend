import test from 'node:test';
import assert from 'node:assert/strict';
import {discover} from '../server/bootstrap-discovery.js';

const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const tenant='33333333-3333-4333-8333-333333333333';
function fixture(){
 const calls=[];
 const db={provider:'mssql',trustedTenantRouting:true,configuredCompanyIds:()=>[a,b],
  resolveTrustedCompanyTenant:async identity=>{calls.push(['tenant',identity.company_id]);return tenant},
  scopedTransaction:async(identity,fn)=>fn(async(sql,args)=>{calls.push([identity.company_id,sql,args]);return identity.company_id===b?[{id:'u',company_id:b}]:[]}),
  bootstrapQuery:()=>{throw Error('global bootstrap query must not run')}};
 return {db,calls};
}
test('SQL Server pre-auth discovery queries each configured company under its resolved tenant',async()=>{
 const {db,calls}=fixture();
 assert.deepEqual(await discover(db,'login',['example']),[{id:'u',company_id:b}]);
 assert.deepEqual(calls.filter(x=>x[0]==='tenant').map(x=>x[1]),[a,b]);
 assert.ok(calls.filter(x=>x[0]!== 'tenant').every(x=>x[2].at(-1)===x[0]));
});
test('discovery fails closed for missing inventories, cross-scope rows, outages, and ambiguity',async()=>{
 for(const mutate of [
  db=>{db.configuredCompanyIds=()=>[]},
  db=>{db.configuredCompanyIds=()=>[a,a]},
  db=>{db.scopedTransaction=async(_identity,fn)=>fn(async()=>[{company_id:b}])},
  db=>{db.resolveTrustedCompanyTenant=async()=>{throw Error('offline')}},
  db=>{db.scopedTransaction=async(identity,fn)=>fn(async()=>[{company_id:identity.company_id}])},
 ]){
  const {db}=fixture();mutate(db);
  await assert.rejects(discover(db,'login',['example']));
 }
});
test('all scoped authentication discovery operations accept only their fixed argument count',async()=>{
 const {db}=fixture();
 for(const [op,args] of [['login',['x']],['session',['x','now']],['logout',['x']],['reset',['x']],['device',['x']],['recoveryUsername',['x']],['recoveryEmail',['x']],['roleCompanies',['x']]]){
  assert.equal((await discover(db,op,args)).length,1);
  await assert.rejects(discover(db,op,[]),/Invalid scoped discovery/);
 }
});
test('company discovery reads each configured company through its trusted scope',async()=>{
 const {db,calls}=fixture();
 db.scopedTransaction=async(identity,fn)=>fn(async(sql,args)=>{
  calls.push([identity.company_id,sql,args]);
  return [{id:identity.company_id}];
 });
 assert.deepEqual(await discover(db,'companies'),[{id:a},{id:b}]);
 assert.deepEqual(calls.filter(x=>x[0]!=='tenant').map(x=>x[2]),[[a],[b]]);
 assert.throws(()=>discover(db,'companies',['unexpected']),/Invalid scoped company/);
});
test('company discovery fails closed on invisible, cross-scope or unavailable companies',async()=>{
 for(const rows of [[],[{id:b}],[{id:a},{id:a}]]){
  const {db}=fixture(); db.scopedTransaction=async(_identity,fn)=>fn(async()=>rows);
  await assert.rejects(discover(db,'companies'),/not visible/);
 }
 const {db}=fixture();db.resolveTrustedCompanyTenant=async()=>{throw Error('offline')};
 await assert.rejects(discover(db,'companies'),/offline/);
});
test('background configuration discovery stays within each trusted company and permits multiple candidates',async()=>{
 for(const operation of ['alertCompanies','digestEmail','digestWhatsapp']){
  const {db,calls}=fixture();
  db.scopedTransaction=async(identity,fn)=>fn(async(sql,args)=>{
   calls.push([identity.company_id,sql,args]);
   return [{id:'one',company_id:identity.company_id},{id:'two',company_id:identity.company_id}];
  });
  const rows=await discover(db,operation);
  assert.equal(rows.length,4);
  assert.deepEqual(calls.filter(x=>x[0]!=='tenant').map(x=>x[2]),[[a],[b]]);
  await assert.rejects(discover(db,operation,['unexpected']),/Invalid scoped discovery/);
  db.scopedTransaction=async(_identity,fn)=>fn(async()=>[{company_id:'foreign-company'}]);
  await assert.rejects(discover(db,operation),/invalid company identity/);
 }
});
test('SFTP discovery deduplicates tenant-wide connections and rejects foreign scopes',async()=>{
 const {db,calls}=fixture();
 db.scopedTransaction=async(identity,fn)=>fn(async(sql,args)=>{
  calls.push([identity.company_id,sql,args]);
  return [{id:'shared',tenant_id:tenant,company_id:null},{id:`own-${identity.company_id}`,tenant_id:tenant,company_id:identity.company_id}];
 });
 const rows=await discover(db,'sftpCandidates');
 assert.equal(rows.length,3);assert.deepEqual(rows.find(r=>r.id==='shared').scopedCompanyIds,[a,b]);
 assert.deepEqual(calls.filter(x=>x[0]!=='tenant').map(x=>x[2]),[[tenant,a],[tenant,b]]);
 assert.equal((await discover(db,'sftpCompanyCandidates',[a,tenant])).length,2);
 await assert.rejects(discover(db,'sftpCompanyCandidates',[a,b]),/tenant does not match/);
 await assert.rejects(discover(db,'sftpCompanyCandidates',[tenant,tenant]),/not configured/);
 db.scopedTransaction=async(identity,fn)=>fn(async()=>[{id:'foreign',tenant_id:tenant,company_id:identity.company_id===a?b:a}]);
 await assert.rejects(discover(db,'sftpCandidates'),/invalid identity/);
});
