import test from 'node:test';
import assert from 'node:assert/strict';
import {backfillSqliteModuleFlags,copyFlagPlan} from '../server/modules/flags/sqliteFlagBackfill.js';
import {createFlagCheckpoint,rollbackFlagCheckpoint,createSqliteFlagCheckpoint,rollbackSqliteFlags} from '../server/modules/flags/sqliteFlagCheckpoint.js';
import {backfillNetworkModuleFlags} from '../server/modules/flags/networkFlagBackfill.js';
import {createNetworkFlagCheckpoint,rollbackNetworkFlags} from '../server/modules/flags/networkFlagCheckpoint.js';

const flag=(id,tenant,company)=>({id,tenant_id:tenant,company_id:company,module_key:'MOD_LEAVE',is_entitled:1,is_enabled:1,mode_code:null,effective_from:null,disabled_reason:null,row_version:1,updated_by:null,updated_at:'2026-01-01'});
const checkpointId='11111111-1111-4111-8111-111111111111';
const options={actorId:'operator',reason:'guard test',maintenanceConfirmed:true,checkpointId};

// A query stub models the helpers' inputs and records writes. No database is opened.
function fixture({multi=true,legacy=[],staged=[],companyIds=['a','b']}={}){
 const companies=companyIds.map(id=>({id}));
 const memberships=companyIds.map((company_id,index)=>({company_id,tenant_id:multi?'t':`t${index}`}));
 const writes=[];
 const q=async(sql,args=[])=>{
  if(/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)){writes.push(sql);return []}
  if(sql==='EXEC dbo.inattend_lock_flag_tables ?')return [{locked_tables:args[0]?8:6}];
  if(sql.includes('TABLOCKX,HOLDLOCK')||sql.startsWith('LOCK TABLE'))return [];
  if(sql.includes('SCHEMA_NAME()'))return [{default_schema:'dbo'}];
  if(sql.includes('FROM sys.tables'))return ['tenant_module_flags','tenant_module_flags_v2'].flatMap(table_name=>[{table_name,column_name:'effective_from',type_name:'nvarchar',max_length:20},{table_name,column_name:'updated_at',type_name:'nvarchar',max_length:80}]);
  if(sql.includes('SELECT legacy_json')||sql==='EXEC dbo.inattend_fm_read_checkpoint ?')return [{legacy_json:JSON.stringify({format:'lossless-flag-strings-v1',rows:legacy}),staged_json:JSON.stringify({format:'lossless-flag-strings-v1',rows:staged}),membership_json:JSON.stringify(memberships)}];
  if(sql.includes("event_type='CUTOVER'")||sql==="EXEC dbo.inattend_fm_has_cutover_event ?, N'CUTOVER'")return [{id:'cutover'}];
  if(sql.includes("event_type='ROLLBACK'")||sql==="EXEC dbo.inattend_fm_has_cutover_event ?, N'ROLLBACK'")return [];
  if(sql.includes('FROM inattend_company_tenants m')||sql==='EXEC dbo.inattend_fm_read_memberships')return memberships;
  if(sql.includes('FROM companies'))return companies;
  if(sql.includes('FROM module_flag_audit'))return [];
  if(sql.includes('FROM tenant_module_flags_v2')||sql==='EXEC dbo.inattend_fm_read_staged_flags')return staged;
  if(sql.includes('FROM tenant_module_flags'))return legacy;
  throw Error(`Unexpected query: ${sql}`);
 };
 return {q,writes,db:provider=>({provider,transaction:fn=>fn(q)})};
}

test('multi-company tenants fail closed even with no defaults, no flags, or cross-company overrides',async()=>{
 for(const legacy of [[],[flag('own','a','a')],[flag('cross','a','b')]]){
  for(const apply of [false,true]){
   const f=fixture({legacy});
   await assert.rejects(copyFlagPlan(f.q,{...options,apply}),/multi-company tenant/);
   assert.deepEqual(f.writes,[]);
  }
 }
});

test('checkpoints and rollback reject existing multi-company inventories before any write',async()=>{
 const f=fixture({legacy:[flag('x','a','a')],staged:[flag('x','t','a')]});
 await assert.rejects(createFlagCheckpoint(f.q,options),/multi-company tenant/);
 await assert.rejects(rollbackFlagCheckpoint(f.q,options),/multi-company tenant/);
 await assert.rejects(backfillSqliteModuleFlags(f.db('sqlite'),{...options,apply:true}),/multi-company tenant/);
 await assert.rejects(createSqliteFlagCheckpoint(f.db('sqlite'),options),/multi-company tenant/);
 await assert.rejects(rollbackSqliteFlags(f.db('sqlite'),options),/multi-company tenant/);
 assert.deepEqual(f.writes,[]);
});

test('network wrappers enforce the same guard without a network database',async()=>{
 for(const provider of ['postgres','mssql']){
  const f=fixture({legacy:[flag('x','a','b')]});
  await assert.rejects(backfillNetworkModuleFlags(f.db(provider),options),/multi-company tenant/);
  if(provider==='mssql'){
   const calls=[];const v2db={provider,transaction:fn=>fn(async(sql)=>{calls.push(sql);throw new Error('A multi-company tenant requires explicit module flag reconciliation.');})};
   await assert.rejects(backfillNetworkModuleFlags(v2db,{...options,apply:true}),/multi-company tenant/);
   await assert.rejects(createNetworkFlagCheckpoint(v2db,options),/multi-company tenant/);
   await assert.rejects(rollbackNetworkFlags(v2db,options),/rollback is disabled/);
   assert.deepEqual(calls,[
    'EXEC dbo.inattend_fm_v2_backfill_copy ?',
    'EXEC dbo.inattend_fm_v2_record_checkpoint ?, ?',
   ]);
  }
  assert.deepEqual(f.writes,[]);
 }
});

test('independent single-company tenants still pass planning',async()=>{
 const f=fixture({multi:false,legacy:[flag('x','a','a'),flag('y','b','b')]});
 assert.deepEqual(await copyFlagPlan(f.q,options),{sourceRows:2,alreadyCopied:0,toCopy:2,applied:0});
 assert.deepEqual(f.writes,[]);
});

test('rollback rejects a company inventory that differs from membership even at equal size',async()=>{
 const f=fixture({multi:false});
 const q=sql=>sql.includes('FROM companies')?Promise.resolve([{id:'a'},{id:'other'}]):f.q(sql);
 await assert.rejects(rollbackFlagCheckpoint(q,options),/active approved tenant mapping/);
 assert.deepEqual(f.writes,[]);
});
