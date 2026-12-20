import test from 'node:test';
import assert from 'node:assert/strict';
import {backfillNetworkModuleFlags} from '../server/modules/flags/networkFlagBackfill.js';
import {createNetworkFlagCheckpoint,rollbackNetworkFlags} from '../server/modules/flags/networkFlagCheckpoint.js';

const checkpointId='11111111-1111-4111-8111-111111111111';
const opts={actorId:'operator',reason:'isolated test',maintenanceConfirmed:true,checkpointId};
const columns=(sourceDate='date',timestampType='nvarchar')=>['tenant_module_flags','tenant_module_flags_v2'].flatMap(table_name=>[
 {table_name,column_name:'effective_from',type_name:table_name==='tenant_module_flags'?sourceDate:'nvarchar',max_length:sourceDate==='date'&&table_name==='tenant_module_flags'?3:20},
 {table_name,column_name:'updated_at',type_name:timestampType,max_length:80},
]);
const flag=(tenant,extra={})=>({id:'flag',tenant_id:tenant,company_id:'company',module_key:'MOD_LEAVE',is_entitled:1,is_enabled:1,mode_code:null,effective_from:'2026-01-01',disabled_reason:null,row_version:1,updated_by:null,updated_at:'2026-01-01T00:00:00.123456Z',...extra});

function fixture({schema='dbo',meta=columns(),legacy=flag('company'),staged=[flag('tenant')]}={}){
 const state={queries:[],writes:[],legacy:[legacy],staged,checkpoint:null};
 const q=async(sql,args=[])=>{
  state.queries.push(sql);
  if(sql.includes('TABLOCKX,HOLDLOCK')||sql.startsWith('LOCK TABLE'))return [];
  if(sql.includes('SCHEMA_NAME()'))return [{default_schema:schema}];
  if(sql==='EXEC dbo.inattend_lock_flag_tables ?')return [{locked_tables:args[0]?8:6}];
  if(sql.includes('FROM sys.tables'))return meta;
  if(sql.startsWith('INSERT INTO module_flag_cutover_checkpoints')||sql.startsWith('EXEC dbo.inattend_fm_insert_checkpoint')){state.writes.push(sql);state.checkpoint={legacy_json:args[3],staged_json:args[4],membership_json:args[5]};return []}
  if(/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)||sql.startsWith('EXEC dbo.inattend_fm_insert_')){state.writes.push(sql);return []}
  if(sql.includes('SELECT legacy_json')||sql==='EXEC dbo.inattend_fm_read_checkpoint ?')return state.checkpoint?[state.checkpoint]:[];
  if(sql.includes("event_type='CUTOVER'")||sql==="EXEC dbo.inattend_fm_has_cutover_event ?, N'CUTOVER'")return [{id:'cutover'}];
  if(sql.includes("event_type='ROLLBACK'")||sql==="EXEC dbo.inattend_fm_has_cutover_event ?, N'ROLLBACK'")return [];
  if(sql.includes('FROM inattend_company_tenants m')||sql==='EXEC dbo.inattend_fm_read_memberships')return [{company_id:'company',tenant_id:'tenant'}];
  if(sql.includes('FROM companies'))return [{id:'company'}];
  if(sql.includes('FROM module_flag_audit'))return [];
  if(sql.includes('FROM tenant_module_flags_v2')||sql==='EXEC dbo.inattend_fm_read_staged_flags')return state.staged;
  if(sql.includes('FROM tenant_module_flags'))return state.legacy;
  throw Error(`Unexpected SQL: ${sql}`);
 };
 return {state,db:{provider:'mssql',transaction:fn=>fn(q)}};
}

test('SQL Server backfill dry-run projects only verified DATE columns and writes route to 0103 signed procs',async()=>{
 const f=fixture();
 const result=await backfillNetworkModuleFlags(f.db,opts);
 assert.equal(result.alreadyCopied,1);
 assert.ok(f.state.queries.some(sql=>sql.includes('CONVERT(NVARCHAR(10),effective_from,23) AS effective_from')));
 assert.ok(!f.state.queries.some(sql=>/CONVERT\([^)]*updated_at/i.test(sql)));
 const seen=[];
 const v2db={provider:'mssql',transaction:fn=>fn(async(sql)=>{seen.push(sql);return [{checkpoint_id:checkpointId,flags:1,companies:1,source_rows:1,already_copied:1,applied:0,flags_restored:0}];})};
 await backfillNetworkModuleFlags(v2db,{...opts,apply:true});
 await createNetworkFlagCheckpoint(v2db,opts);
 await assert.rejects(rollbackNetworkFlags(v2db,opts),/rollback is disabled/);
 assert.deepEqual(seen,[
  'EXEC dbo.inattend_fm_v2_backfill_copy ?',
  'EXEC dbo.inattend_fm_v2_record_checkpoint ?, ?',
 ]);
});

test('unrecognized date or timestamp types and missing metadata fail before dry-run reads',async()=>{
 for(const meta of [[],columns('datetime2'),columns('date','datetime2')]){
  const f=fixture({meta});
  await assert.rejects(backfillNetworkModuleFlags(f.db,opts),/metadata/);
  assert.deepEqual(f.state.writes,[]);
 }
 const f=fixture({schema:'other'});
 await assert.rejects(backfillNetworkModuleFlags(f.db,opts),/dbo default schema/);
 assert.deepEqual(f.state.writes,[]);
});

test('driver Date objects still fail closed if projection does not produce strings',async()=>{
 const f=fixture({legacy:flag('company',{effective_from:new Date('2026-01-01T00:00:00Z')})});
 await assert.rejects(backfillNetworkModuleFlags(f.db,opts),/requires a lossless string/);
 assert.deepEqual(f.state.writes,[]);
});

test('PostgreSQL planning retains the lossless Date-object guard',async()=>{
 const f=fixture({legacy:flag('company',{updated_at:new Date('2026-01-01T00:00:00Z')})});
 const db={...f.db,provider:'postgres'};
 await assert.rejects(backfillNetworkModuleFlags(db,opts),/requires a lossless string/);
 await assert.rejects(backfillNetworkModuleFlags(db,{...opts,apply:true}),/PostgreSQL writes remain disabled/);
 assert.deepEqual(f.state.writes,[]);
});
