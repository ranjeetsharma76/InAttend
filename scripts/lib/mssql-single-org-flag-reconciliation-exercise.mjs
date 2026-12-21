// Only called with the marker-guarded disposable transaction supplied by P0.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {FLAG_FIELDS} from '../../server/modules/flags/sqliteFlagBackfill.js';
import {planSingleOrgFlagReconciliation} from '../../server/modules/flags/singleOrgReconciliation.js';

export async function exerciseFlagReconciliation({q,auditTransaction,organizationId,companies,now}){
 const ids=[randomUUID(),randomUUID()];
 for(let i=0;i<2;i++)await q('INSERT INTO tenant_module_flags(id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,row_version,updated_at) VALUES(?,?,NULL,?,1,?,NULL,1,?)',[ids[i],companies[i],'MOD_LEAVE',i?0:1,now]);
 const inspect=async query=>planSingleOrgFlagReconciliation({organizationId,
  organizations:await query('SELECT id,status FROM inattend_tenants'),
  companies:await query('SELECT id FROM companies'),
  memberships:await query('SELECT m.company_id,m.tenant_id,t.status FROM inattend_company_tenants m JOIN inattend_tenants t ON t.id=m.tenant_id'),
  legacy:await query(`SELECT ${FLAG_FIELDS.join(',')} FROM tenant_module_flags ORDER BY id`),
  staged:await query(`SELECT ${FLAG_FIELDS.join(',')} FROM inattend_single_org_module_flags ORDER BY id`),
  settings:await query('SELECT company_id,data FROM company_settings'),
  history:await query('SELECT id,tenant_id,company_id FROM module_flag_audit')});
 const copy=async(query,failAfterFirst=false)=>{
  const plan=await inspect(query);assert.equal(plan.ready,true,plan.blockers.join('; '));
  for(let i=0;i<plan.missing.length;i++){
   const row=plan.missing[i];await query(`INSERT INTO inattend_single_org_module_flags(${FLAG_FIELDS.join(',')}) VALUES(${FLAG_FIELDS.map(()=>'?').join(',')})`,FLAG_FIELDS.map(k=>row[k]));
   if(failAfterFirst&&i===0)throw new Error('synthetic rollback');
  }
  return plan;
 };
 const preview=await auditTransaction(inspect);assert.equal(preview.toCopy,2);assert.equal(preview.releaseApproved,false);
 await assert.rejects(auditTransaction(async query=>{
  await query('INSERT INTO company_settings(company_id,data,updated_at,updated_by) VALUES(?,?,?,?)',[companies[0],JSON.stringify({features:{payrollMode:'full'}}),now,'fixture']);
  assert.equal((await inspect(query)).ready,false,'Existing feature settings need explicit review');throw new Error('synthetic settings rollback');
 }),/synthetic settings rollback/);
 await assert.rejects(auditTransaction(async query=>{
  await query('INSERT INTO module_flag_audit(id,tenant_id,company_id,actor_person_id,actor_name,actor_role,before_json,after_json,reason,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[randomUUID(),companies[0],companies[0],'fixture','Fixture','fixture','{}','{}','fixture',now]);
  assert.equal((await inspect(query)).ready,false,'Historical legacy ownership needs explicit review');throw new Error('synthetic history rollback');
 }),/synthetic history rollback/);
 await assert.rejects(auditTransaction(async query=>{
  const row={...preview.missing[0],is_enabled:1-preview.missing[0].is_enabled};await query(`INSERT INTO inattend_single_org_module_flags(${FLAG_FIELDS.join(',')}) VALUES(${FLAG_FIELDS.map(()=>'?').join(',')})`,FLAG_FIELDS.map(k=>row[k]));
  assert.equal((await inspect(query)).ready,false,'Conflicting staged row must block');throw new Error('synthetic conflict rollback');
 }),/synthetic conflict rollback/);
 await assert.rejects(auditTransaction(query=>copy(query,true)),/synthetic rollback/);
 assert.equal(Number((await q('SELECT COUNT(*) n FROM inattend_single_org_module_flags'))[0].n),0);
 await auditTransaction(query=>copy(query));
 const replay=await auditTransaction(inspect);assert.equal(replay.ready,true);assert.equal(replay.toCopy,0);assert.equal(replay.alreadyCopied,2);
 assert.equal(Number((await q('SELECT COUNT(*) n FROM tenant_module_flags'))[0].n),2,'Legacy rows must remain untouched');
 await q('UPDATE tenant_module_flags SET is_enabled=0 WHERE id=?',[ids[0]]);
 const drift=await auditTransaction(inspect);assert.equal(drift.ready,false,'Source drift must block replay');
 await q('UPDATE tenant_module_flags SET is_enabled=1 WHERE id=?',[ids[0]]);
 return {sourceRows:2,companyDefaultsKeptSeparate:true,stagedRows:2,atomicRollback:true,idempotentReplay:true,sourceDriftDetected:true,legacyRowsPreserved:true,settingsHistoryAndConflictsBlocked:true,productionGateClosed:true};
}
