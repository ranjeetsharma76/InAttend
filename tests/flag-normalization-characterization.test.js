import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import parsePostgresDate from 'postgres-date';
import {copyFlagPlan,normalizeFlag} from '../server/modules/flags/sqliteFlagBackfill.js';
import {createFlagCheckpoint,rollbackFlagCheckpoint} from '../server/modules/flags/sqliteFlagCheckpoint.js';

const flag=(id,tenant,extra={})=>({id,tenant_id:tenant,company_id:'company',module_key:'MOD_LEAVE',
 is_entitled:1,is_enabled:0,mode_code:null,effective_from:'2026-01-01',disabled_reason:null,
 row_version:1,updated_by:null,updated_at:'2026-01-01T00:00:00.123Z',...extra});

// In-memory query stub captures the real checkpoint serialization and comparison.
function fixture(legacy,staged){
 const state={legacy:[legacy],staged:[staged],checkpoint:null,writes:[],memberships:[{company_id:'company',tenant_id:'tenant'}]};
 const q=async(sql,args=[])=>{
  if(sql.startsWith('INSERT INTO module_flag_cutover_checkpoints')){
   state.writes.push(sql);state.checkpoint={legacy_json:args[3],staged_json:args[4],membership_json:args[5]};return [];
  }
  if(/^\s*(INSERT|UPDATE|DELETE)/i.test(sql)){state.writes.push(sql);return []}
  if(sql.includes('SELECT legacy_json'))return state.checkpoint?[state.checkpoint]:[];
  if(sql.includes('module_flag_cutover_events'))return [];
  if(sql.includes('FROM inattend_company_tenants m'))return state.memberships;
  if(sql.includes('FROM companies'))return state.memberships.map(row=>({id:row.company_id}));
  if(sql.includes('FROM module_flag_audit'))return [];
  if(sql.includes('FROM tenant_module_flags_v2'))return state.staged;
  if(sql.includes('FROM tenant_module_flags'))return state.legacy;
  throw Error(`Unexpected query: ${sql}`);
 };
 return {q,state};
}
const options={actorId:'operator',reason:'characterization'};
async function checkpoint(f){const cp=await createFlagCheckpoint(f.q,options);f.state.writes=[];return cp.checkpointId}

test('boolean and integer flags normalize to identical checkpoint comparisons',async()=>{
 const f=fixture(flag('one','company',{is_entitled:true,is_enabled:false}),flag('one','tenant'));
 const id=await checkpoint(f);
 assert.equal(JSON.parse(f.state.checkpoint.legacy_json).rows[0].is_entitled,1);
 f.state.legacy[0]={...f.state.legacy[0],is_entitled:1,is_enabled:0};
 const result=await rollbackFlagCheckpoint(f.q,{...options,checkpointId:id});
 assert.equal(result.flagsRestored,0);
 assert.ok(!f.state.writes.some(sql=>/^(INSERT INTO|UPDATE) tenant_module_flags\b/.test(sql)));
});

test('calendar Date objects fail closed in all process timezones while strings remain exact',()=>{
 const script=`const parse=require('postgres-date'); import('./server/modules/flags/sqliteFlagBackfill.js').then(({normalizeFlag})=>{try{normalizeFlag({id:'x',tenant_id:'t',company_id:null,module_key:'m',is_entitled:1,is_enabled:0,mode_code:null,effective_from:parse('2026-01-01'),disabled_reason:null,row_version:1,updated_by:null,updated_at:'2026'},'tenant');process.exitCode=2}catch(e){process.stdout.write(e.message)}})`;
 for(const zone of ['UTC','Asia/Kolkata','America/Los_Angeles']){
  const child=spawnSync(process.execPath,['-e',script],{cwd:process.cwd(),env:{...process.env,TZ:zone},encoding:'utf8'});
  assert.equal(child.status,0,child.stderr);
  assert.match(child.stdout,/requires a lossless string/,zone);
 }
 assert.equal(normalizeFlag(flag('one','company'),'tenant').effective_from,'2026-01-01');
});

test('checkpoint preflight rejects the timezone-shifted date against an unshifted staged value',async()=>{
 const f=fixture(flag('one','company',{effective_from:new Date('2025-12-31T18:30:00.000Z')}),flag('one','tenant'));
 await assert.rejects(createFlagCheckpoint(f.q,options),/requires a lossless string/);
 await assert.rejects(copyFlagPlan(f.q,{...options,apply:true}),/requires a lossless string/);
 assert.deepEqual(f.state.writes,[]);
});

test('driver-converted timestamps fail closed before checkpoint or rollback writes',async()=>{
 const before=parsePostgresDate('2026-01-01 00:00:00.123456+00');
 const after=parsePostgresDate('2026-01-01 00:00:00.123789+00');
 assert.equal(after.toISOString(),before.toISOString());
 const f=fixture(flag('one','company',{updated_at:before}),flag('one','tenant'));
 await assert.rejects(createFlagCheckpoint(f.q,options),/requires a lossless string/);
 assert.deepEqual(f.state.writes,[]);
 f.state.legacy[0]={...f.state.legacy[0],updated_at:'2026-01-01T00:00:00.123Z'};
 const id=await checkpoint(f);f.state.legacy[0]={...f.state.legacy[0],updated_at:after};
 await assert.rejects(rollbackFlagCheckpoint(f.q,{...options,checkpointId:id}),/requires a lossless string/);
 assert.deepEqual(f.state.writes,[]);
});

test('64-character IDs pass while longer IDs fail before checkpoint writes',async()=>{
 for(const length of [64,65,128]){
  const key='x'.repeat(length),f=fixture(flag(key,'company'),flag(key,'tenant'));
  if(length===64){const id=await checkpoint(f);assert.equal((await rollbackFlagCheckpoint(f.q,{...options,checkpointId:id})).flagsRestored,0)}
  else{
   await assert.rejects(createFlagCheckpoint(f.q,options),/cannot be represented safely/);
   assert.deepEqual(f.state.writes,[]);
  }
 }
});

test('unversioned existing snapshots remain untouched and cannot be automatically rolled back',async()=>{
 const f=fixture(flag('one','company'),flag('one','tenant'));
 const id=await checkpoint(f);
 f.state.checkpoint.legacy_json=JSON.stringify(JSON.parse(f.state.checkpoint.legacy_json).rows);
 const old=f.state.checkpoint.legacy_json;
 await assert.rejects(rollbackFlagCheckpoint(f.q,{...options,checkpointId:id}),/cannot prove lossless values/);
 assert.equal(f.state.checkpoint.legacy_json,old);
 assert.deepEqual(f.state.writes,[]);
});

test('unknown snapshot versions fail closed without changing the stored snapshot',async()=>{
 const f=fixture(flag('one','company'),flag('one','tenant'));const id=await checkpoint(f);
 const snapshot=JSON.parse(f.state.checkpoint.staged_json);snapshot.format='future-format';
 f.state.checkpoint.staged_json=JSON.stringify(snapshot);const original=f.state.checkpoint.staged_json;
 await assert.rejects(rollbackFlagCheckpoint(f.q,{...options,checkpointId:id}),/unknown checkpoint format/);
 assert.equal(f.state.checkpoint.staged_json,original);assert.deepEqual(f.state.writes,[]);
});

test('lossless timestamp strings retain sub-millisecond changes for snapshot comparison',async()=>{
 const value='2026-01-01T00:00:00.123456Z';
 const f=fixture(flag('one','company',{updated_at:value}),flag('one','tenant',{updated_at:value}));
 const id=await checkpoint(f);
 f.state.legacy[0]={...f.state.legacy[0],updated_at:'2026-01-01T00:00:00.123789Z'};
 await assert.rejects(rollbackFlagCheckpoint(f.q,{...options,checkpointId:id}),/Legacy flags changed/);
 assert.deepEqual(f.state.writes,[]);
});

test('new oversized staged IDs after checkpoint still fail rollback before writes',async()=>{
 const f=fixture(flag('one','company'),flag('one','tenant'));
 const id=await checkpoint(f);
 f.state.staged.push(flag('x'.repeat(65),'tenant',{module_key:'MOD_OTHER'}));
 await assert.rejects(rollbackFlagCheckpoint(f.q,{...options,checkpointId:id}),/cannot be represented safely/);
 assert.deepEqual(f.state.writes,[]);
});

test('missing, null, empty and falsy fields are validated without coercing distinct values',()=>{
 const valid=flag('one','company');
 for(const key of ['id','tenant_id','module_key','updated_at'])for(const value of [null,'',0,false])
  assert.throws(()=>normalizeFlag({...valid,[key]:value},'tenant'));
 for(const key of ['is_entitled','is_enabled']){
  for(const value of [null,'',undefined,'0','1',2])assert.throws(()=>normalizeFlag({...valid,[key]:value},'tenant'));
  for(const value of [false,0,true,1])assert.equal(normalizeFlag({...valid,[key]:value},'tenant')[key],Number(value));
 }
 for(const value of [null,'',false,0,1.5])assert.throws(()=>normalizeFlag({...valid,row_version:value},'tenant'));
 for(const key of ['company_id','effective_from'])for(const value of ['',false,0])assert.throws(()=>normalizeFlag({...valid,[key]:value},'tenant'));
 for(const key of ['company_id','mode_code','effective_from','disabled_reason','updated_by'])assert.equal(normalizeFlag({...valid,[key]:null},'tenant')[key],null);
 for(const key of ['mode_code','disabled_reason','updated_by'])assert.equal(normalizeFlag({...valid,[key]:''},'tenant')[key],'');
 const missing={...valid};delete missing.company_id;assert.throws(()=>normalizeFlag(missing,'tenant'),/missing/);
});

test('versioned checkpoints compare canonical rows irrespective of prior locale order and query order',async()=>{
 const f=fixture(flag('a','company',{module_key:'A'}),flag('a','tenant',{module_key:'A'}));
 f.state.legacy.push(flag('Z','company',{module_key:'Z'}),flag('ä','company',{module_key:'U'}));
 f.state.staged.push(flag('Z','tenant',{module_key:'Z'}),flag('ä','tenant',{module_key:'U'}));
 const id=await checkpoint(f);
 const legacy=JSON.parse(f.state.checkpoint.legacy_json),staged=JSON.parse(f.state.checkpoint.staged_json);
 assert.deepEqual(legacy.rows.map(r=>r.id),['Z','a','ä']);
 legacy.rows.reverse();staged.rows.reverse();
 f.state.checkpoint.legacy_json=JSON.stringify(legacy);f.state.checkpoint.staged_json=JSON.stringify(staged);
 f.state.legacy.reverse();f.state.staged.reverse();
 assert.equal((await rollbackFlagCheckpoint(f.q,{...options,checkpointId:id})).flagsRestored,0);
});

test('membership comparison ignores ordering but rejects duplicates before writing',async()=>{
 const f=fixture(flag('one','company'),flag('one','tenant'));
 f.state.memberships.push({company_id:'another',tenant_id:'another-tenant'});
 const id=await checkpoint(f),membership=JSON.parse(f.state.checkpoint.membership_json);
 f.state.checkpoint.membership_json=JSON.stringify(membership.reverse());f.state.memberships.reverse();
 assert.equal((await rollbackFlagCheckpoint(f.q,{...options,checkpointId:id})).flagsRestored,0);
 f.state.writes=[];f.state.checkpoint.membership_json=JSON.stringify([membership[0],membership[0]]);
 await assert.rejects(rollbackFlagCheckpoint(f.q,{...options,checkpointId:id}),/duplicate checkpoint membership/);
 assert.deepEqual(f.state.writes,[]);
});

test('checkpoint ordering does not depend on process locale',()=>{
 const script=`import('./server/modules/flags/sqliteFlagCheckpoint.js').then(async({createFlagCheckpoint})=>{const base={company_id:'c',module_key:'m',is_entitled:1,is_enabled:1,mode_code:null,effective_from:null,disabled_reason:null,row_version:1,updated_by:null,updated_at:'2026'};let saved;const q=async(s,a)=>{if(s.startsWith('INSERT INTO module_flag_cutover_checkpoints')){saved=JSON.parse(a[3]);return []}if(s.includes('FROM inattend_company_tenants m'))return [{company_id:'c',tenant_id:'t'}];if(s.includes('FROM companies'))return [{id:'c'}];if(s.includes('FROM module_flag_audit'))return [];if(s.includes('FROM tenant_module_flags_v2'))return ['a','Z','ä'].map((id,i)=>({...base,id,module_key:'m'+i,tenant_id:'t'}));if(s.includes('FROM tenant_module_flags'))return ['a','Z','ä'].map((id,i)=>({...base,id,module_key:'m'+i,tenant_id:'c'}));throw Error(s)};await createFlagCheckpoint(q,{actorId:'a',reason:'r'});process.stdout.write(JSON.stringify(saved.rows.map(r=>r.id)))})`;
 for(const locale of ['en_US.UTF-8','sv_SE.UTF-8','tr_TR.UTF-8']){
  const child=spawnSync(process.execPath,['-e',script],{cwd:process.cwd(),env:{...process.env,LANG:locale,LC_ALL:locale},encoding:'utf8'});
  assert.equal(child.status,0,child.stderr);assert.deepEqual(JSON.parse(child.stdout),['Z','a','ä']);
 }
});

test('duplicate or noncanonical snapshot identities fail before rollback writes',async()=>{
 for(const mutation of ['duplicate-id','duplicate-key','null-flag','extra-field']){
  const f=fixture(flag('one','company'),flag('one','tenant'));const id=await checkpoint(f);
  const snapshot=JSON.parse(f.state.checkpoint.staged_json),row=snapshot.rows[0];
  if(mutation==='duplicate-id')snapshot.rows.push({...row,module_key:'OTHER'});
  if(mutation==='duplicate-key')snapshot.rows.push({...row,id:'other'});
  if(mutation==='null-flag')row.is_enabled=null;
  if(mutation==='extra-field')row.unexpected='value';
  f.state.checkpoint.staged_json=JSON.stringify(snapshot);
  await assert.rejects(rollbackFlagCheckpoint(f.q,{...options,checkpointId:id}),/Duplicate|boolean or 0\/1|not canonical/);
  assert.deepEqual(f.state.writes,[]);
 }
});
