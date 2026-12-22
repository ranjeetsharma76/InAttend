// Runs against an explicitly named demo employee using the configured runtime identity.
// The roster, revision and audit records are always rolled back.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openDatabase} from '../server/database.js';
import {resolveSingleIdentityConnection} from '../server/mssql-single-identity-secret.js';
import {singleIdentityCompanyIds} from '../server/mssql-single-identity-config.js';
import {rescheduleWeeklyOffConflict} from '../server/modules/onboarding/weeklyOffReschedule.js';
import {rosterFingerprint} from '../server/modules/onboarding/rosterKeep.js';
import {buildShiftWindowUtc} from '../shared/attendance/punchCalculator.js';

const [confirmation,employeeCode,shiftCode,actorName]=process.argv.slice(2);
if(confirmation!=='--rollback-demo' || !/^DEMO-[A-Z0-9-]+$/.test(employeeCode||'') || !/^DEMO-[A-Z0-9-]+$/.test(shiftCode||'') || !actorName)throw new Error('Usage: --rollback-demo DEMO-EMPLOYEE DEMO-SHIFT "Admin display name"');
const companies=singleIdentityCompanyIds();
if(!companies||companies.length!==1)throw new Error('An explicitly configured single-company SQL Server is required.');
const company=companies[0];
const db=await openDatabase({provider:'mssql',url:await resolveSingleIdentityConnection(),trustedTenantRouting:true,singleIdentityCompanyIds:companies,schemaMode:'verify'});
const rollback=new Error('Intentional rollback');
try{
 const identity={company_id:company,companies:[company]};identity.tenant_id=await db.resolveTrustedCompanyTenant(identity);
 try{await db.scopedTransaction(identity,async q=>{
  const employee=(await q('SELECT id FROM employees WHERE company_id=? AND employee_number=? AND status=?',[company,employeeCode,'Active']))[0];
  const master=(await q('SELECT * FROM shift_masters WHERE company_id=? AND code=? AND status=?',[company,shiftCode,'Active']))[0];
  const actor=(await q('SELECT id FROM users WHERE company_id=? AND display_name=?',[company,actorName]))[0];
  assert.ok(employee&&master&&actor,'Demo employee, shift and actor must exist.');
  const base=new Date(Date.now()+90*86400000);base.setUTCHours(12,0,0,0);base.setUTCDate(base.getUTCDate()+(6-base.getUTCDay()+7)%7);
  const date=base.toISOString().slice(0,10);base.setUTCDate(base.getUTCDate()+2);const targetDate=base.toISOString().slice(0,10);
  const assignment=(await q('SELECT site_id FROM employee_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)',[company,employee.id,date,targetDate]))[0];
  assert.ok(assignment,'Employee must have an assignment covering the test dates.');
  const site=(await q('SELECT time_zone FROM sites WHERE company_id=? AND id=?',[company,assignment.site_id]))[0];
  const policy=(await q('SELECT * FROM site_weekly_off_policies WHERE company_id=? AND site_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1',[company,assignment.site_id,date]))[0];
  assert.ok(policy&&JSON.parse(policy.weekly_off_json).includes(6),'Saturday must be a weekly off.');
  assert.equal((await q('SELECT id FROM shift_rosters WHERE company_id=? AND employee_id=? AND shift_date>=? AND shift_date<=?',[company,employee.id,date,targetDate])).length,0,'Demo test dates must be empty.');
  const w=buildShiftWindowUtc({attendanceDate:date,startTime:master.start_time,endTime:master.end_time,overnight:!!Number(master.overnight),timeZone:site.time_zone,captureBeforeMinutes:Number(master.capture_before_minutes),captureAfterMinutes:Number(master.capture_after_minutes)});
  const id=randomUUID(),now=new Date().toISOString();
  await q('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by,shift_master_id,shift_version,status,break_minutes,half_day_minutes,min_present_minutes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[id,company,employee.id,date,w.shiftStartUtc,w.shiftEndUtc,w.captureStartUtc,w.captureEndUtc,Number(master.grace_minutes),now,actor.id,master.id,Number(master.version),'Published',Number(master.break_minutes),Number(master.half_day_minutes),Number(master.min_present_minutes)]);
  const roster=(await q('SELECT * FROM shift_rosters WHERE company_id=? AND id=?',[company,id]))[0];
  const audit=(query,u,action,target)=>query('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',[randomUUID(),company,u.id,action,target,new Date().toISOString()]);
  const args={company,user:{id:actor.id,company_id:company},siteScope:null,rosterId:id,policyId:policy.id,fingerprint:rosterFingerprint(roster),reason:'Rollback-only demo test',targetDate,audit};
  await assert.rejects(()=>rescheduleWeeklyOffConflict(q,{...args,fingerprint:'0'.repeat(64)}),/Roster changed/);
  await assert.rejects(()=>rescheduleWeeklyOffConflict(q,{...args,siteScope:['00000000-0000-4000-8000-000000000000']}));
  const self=(await q('SELECT user_id FROM employee_accounts WHERE company_id=? AND employee_id=?',[company,employee.id]))[0];
  assert.ok(self,'Demo employee must have an account.');
  await assert.rejects(()=>rescheduleWeeklyOffConflict(q,{...args,user:{id:self.user_id,company_id:company}}),/own roster/);
  const sunday=new Date(date+'T12:00:00Z');sunday.setUTCDate(sunday.getUTCDate()+1);
  await assert.rejects(()=>rescheduleWeeklyOffConflict(q,{...args,targetDate:sunday.toISOString().slice(0,10)}),/weekly off/);
  const moved=await rescheduleWeeklyOffConflict(q,args);assert.equal(moved.date,targetDate);
  assert.equal((await q('SELECT shift_date FROM shift_rosters WHERE company_id=? AND id=?',[company,id]))[0].shift_date,targetDate);
  assert.equal((await q("SELECT id FROM shift_roster_revisions WHERE company_id=? AND roster_id=? AND after_data LIKE '%weekly_off_rescheduled%'",[company,id])).length,1);
  assert.equal((await q("SELECT id FROM audit_events WHERE company_id=? AND target_id=? AND action='roster.weekly_off_rescheduled'",[company,id])).length,1);
  await assert.rejects(()=>rescheduleWeeklyOffConflict(q,args),/Roster changed/);
  throw rollback;
 });}catch(error){if(error!==rollback)throw error}
 console.log('SQL Server reschedule, audit, stale request, self-approval, site scope and weekly-off checks passed; all changes rolled back.');
}finally{await db.close()}
