import test from 'node:test';
import assert from 'node:assert/strict';
import {guardBatches} from '../server/modules/attendance/crossEngineGuards.js';
import {translateSqlForProvider} from '../server/db-dialect.js';
import {sealedPeriodForPunch,sealedTimeMatch} from '../server/sealed-time.js';
import {deviceSignoffGuardsMigration} from '../server/modules/attendance/deviceSignoffGuardsMigration.js';
import {sftpTenantMembersMigration} from '../server/modules/attendance/sftpTenantMembersMigration.js';
import {discoverySql} from '../server/bootstrap-discovery.js';

test('SFTP membership discovery is paired, read-only and restricted by active shared connection',async()=>{
 for(const provider of ['postgres','mssql']){
  const batches=[];await sftpTenantMembersMigration.run(async sql=>batches.push(sql),provider);
  const sql=batches.join('\n');assert.match(sql,/inattend_sftp_tenant_members/i);
  assert.match(sql,/company_id IS NULL/i);assert.match(sql,/status='Active'/i);
  assert.match(sql,/direction IN \('INBOUND','BIDIRECTIONAL'\)/i);assert.match(sql,/REVOKE/i);
  assert.match(discoverySql('sftpTenantMembers',provider),/inattend_sftp_tenant_members/);
 }
 const sqlite=[];await sftpTenantMembersMigration.run(async sql=>sqlite.push(sql),'sqlite');assert.deepEqual(sqlite,[]);
});

test('device and payroll sign-off guard migrations are paired and SQLite is unchanged',async()=>{
 for(const provider of ['postgres','mssql']){
  const batches=[];await deviceSignoffGuardsMigration.run(async sql=>batches.push(sql),provider);
  const sql=batches.join('\n');
  for(const name of ['device_site_bindings','device_credential_revocations','device_mapping_history','device_mapping_reviews','payroll_site_signoff_policies','payroll_site_signoffs','payroll_site_signoff_withdrawals'])assert.match(sql,new RegExp(name,'i'));
  assert.match(sql,/requires reconciliation/i);assert.match(sql,/immutable/i);
  assert.match(sql,provider==='postgres'?/FOR SHARE/i:/UPDLOCK,HOLDLOCK/i);
 }
 const sqlite=[];await deviceSignoffGuardsMigration.run(async sql=>sqlite.push(sql),'sqlite');assert.deepEqual(sqlite,[]);
});

test('cross-engine guard batches preserve cancellation and sealed-time contracts',()=>{
 for(const provider of ['postgres','mssql']){
  const batches=guardBatches(provider),sql=batches.join('\n');
  assert.ok(batches.length>=9,`${provider} batches`);
  assert.match(sql,/active_shift_rosters/i);
  assert.match(sql,/Cancelled rosters.*immutable/i);
  assert.match(sql,/Roster identities are immutable|roster_identity_immutable/i);
  assert.match(sql,/roster_revision_immutable/i);
  assert.match(sql,/sealed_snapshot_immutable/i);
  assert.match(sql,/Sealed period source is locked/i);
  assert.match(sql,/regularization_requests/i);
  assert.match(sql,/punches/i);
  assert.match(sql,/employee_assignments/i);
  assert.match(sql,/site_time_zones/i);
  for(const batch of batches)assert.equal(translateSqlForProvider(provider,batch),batch,`${provider} guard SQL must not be rewritten`);
  const sources=guardBatches(provider,70);
  assert.match(sources.join('\n'),/leave_requests/i);assert.match(sources.join('\n'),/payroll_confirmed_absences/i);assert.match(sources.join('\n'),/payroll_arrears_voids/i);assert.match(sources.join('\n'),/Sealed period source is locked/i);
  for(const batch of sources)assert.equal(translateSqlForProvider(provider,batch),batch,`${provider} protected-source SQL must not be rewritten`);
 }
 const sqlite=sealedTimeMatch('x.company_id','x.employee_id','x.occurred_at',true);
 assert.match(sqlite,/active_shift_rosters/);assert.match(sqlite,/inattend_local_day/);assert.match(sqlite,/site_time_zones/);
 assert.deepEqual(guardBatches('sqlite'),[]);
});

test('portable sealed-time lookup uses active capture windows and historical site dates',async()=>{
 let shifts=[];
 const q=async sql=>{
  if(sql.includes('FROM payroll_period_drafts'))return [{period:'2026-11'}];
  if(sql.includes('FROM active_shift_rosters'))return shifts;
  if(sql.includes('FROM employee_assignments'))return [{site_id:'site',effective_from:'2020-01-01',effective_to:null,time_zone:'Asia/Kolkata'}];
  if(sql.includes('FROM site_time_zones'))return [];
  throw Error('Unexpected query');
 };
 assert.equal(await sealedPeriodForPunch(q,'company','employee','2026-12-01T00:30:00.000Z'),null);
 shifts=[{shift_date:'2026-11-30'}];
 assert.equal(await sealedPeriodForPunch(q,'company','employee','2026-12-01T00:30:00.000Z'),'2026-11');
 shifts=[];
 assert.equal(await sealedPeriodForPunch(q,'company','employee','2026-11-30T12:00:00.000Z'),'2026-11');
});
