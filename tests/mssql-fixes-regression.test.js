import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mssqlNullableUniqueMigration} from '../server/modules/attendance/mssqlNullableUniqueMigration.js';
import {externalCodeMappingsIndexesMigration} from '../server/modules/attendance/externalCodeMappingsIndexesMigration.js';
import {auditOperatorProcsMigration} from '../server/modules/attendance/auditOperatorProcsMigration.js';
import {flagOperatorProcsMigration} from '../server/modules/attendance/flagOperatorProcsMigration.js';
import {executeMonthlyCompanyAccrual,lapseExpiredLeaveAndCompOff} from '../server/leave-accrual-service.js';
import {punchMatchesPeriod} from '../server/sealed-time.js';
import {assertEmployeeSiteInstant,loadLocalDayMap,localDayExpr} from '../server/site-scope.js';
import {translateSqlForProvider} from '../server/db-dialect.js';

test('migration 0081 is MSSQL-only, uses filtered unique indexes, and performs no privilege changes',async()=>{
 assert.equal(mssqlNullableUniqueMigration.version,81);
 for(const provider of ['sqlite','postgres','mysql']){
  const seen=[];
  await mssqlNullableUniqueMigration.run(async sql=>seen.push(sql),provider);
  assert.deepEqual(seen,[],`${provider} must be a no-op`);
 }
 const batches=[];
 await mssqlNullableUniqueMigration.run(async sql=>batches.push(sql),'mssql');
 const sql=batches.join('\n').replace(/^--.*$/gm,'');
 assert.equal(batches.length,2);
 for(const batch of batches){
  assert.match(batch,/^\s*SET QUOTED_IDENTIFIER ON;\s*SET ANSI_NULLS ON;/im);
  assert.match(batch,/DECLARE\s+@tbl\d+\s+INT\s*=\s*OBJECT_ID\([^)]+,\s*N'U'\);\s*IF\s+@tbl\d+\s+IS NULL\s+THROW 51000/i);
  assert.match(batch,/chk\.key_cnt\s*=\s*2\s+AND\s+chk\.k1\s*=\s*1\s+AND\s+chk\.k2\s*=\s*1/i);
  assert.match(batch,/IF @unexpected\d+\s*>\s*0\s+THROW 51000/i);
  assert.match(batch,/IF @exactCnt\d+\s*>\s*1\s+THROW 51000/i);
  assert.match(batch,/i\.is_unique\s*=\s*1\s+AND\s+i\.has_filter\s*=\s*1/i);
  assert.match(batch,/i\.filter_definition[\s\S]*isnotnull/i);
  assert.match(batch,/THROW 51000, 'Existing uq_/i);
 }
 assert.match(sql,/uq_leave_ledger_company_idempotency[\s\S]*ON dbo\.leave_ledger\(company_id,\s*idempotency_key\)\s*WHERE idempotency_key IS NOT NULL/i);
 assert.match(sql,/uq_device_event_log_external_id[\s\S]*ON dbo\.device_event_log\(device_id,\s*external_id\)\s*WHERE external_id IS NOT NULL/i);
 assert.doesNotMatch(sql,/\b(GRANT|REVOKE|DENY|CREATE\s+LOGIN|ALTER\s+ROLE|DROP\s+TABLE)\b/i);
});

test('leave-accrual-service contains no Promise.all calls that violate MSSQL single-request transactions',()=>{
 const source=readFileSync(new URL('../server/leave-accrual-service.js',import.meta.url),'utf8');
 assert.doesNotMatch(source,/Promise\.all\s*\(/);
});

// Strict single-in-flight stub mimicking node-mssql/tedious Transaction behavior.
function singleFlightQuery(handler){
 let active=0,maxConcurrent=0,count=0;
 const q=async(sql,args=[])=>{
  active++;
  if(active>maxConcurrent)maxConcurrent=active;
  if(active>1){
   active--;
   throw Object.assign(new Error("Can't acquire connection for the request. There is another request in progress."),{code:'EREQINPROG'});
  }
  count++;
  // Yield across a microtask so any concurrent call overlaps and triggers EREQINPROG.
  await new Promise(resolve=>setImmediate(resolve));
  try{return await handler(sql,args)}
  finally{active--}
 };
 return {q,stats:()=>({maxConcurrent,count})};
}

test('executeMonthlyCompanyAccrual sequences all transaction queries strictly one at a time',async()=>{
 const inserted=[];
 const stub=singleFlightQuery(sql=>{
  if(sql.includes('FROM leave_types'))return [{id:'lt-1',code:'CL',name:'Casual',annual_entitlement:12,accrual:'monthly',prorate_mid_period:0,min_service_days:0}];
  if(sql.includes('FROM leave_accrual_rules'))return [];
  if(sql.includes('FROM employments'))return [{employee_id:'e-1',start_date:'2025-01-01',end_date:'9999-12-31'}];
  if(sql.includes('FROM leave_ledger WHERE company_id=? AND idempotency_key=?'))return [];
  if(sql.startsWith('INSERT INTO leave_ledger')){inserted.push(sql);return []}
  if(sql.includes('FROM leave_accrual_runs'))return [];
  if(sql.startsWith('INSERT INTO leave_accrual_runs'))return [];
  throw Error(`Unexpected SQL: ${sql}`);
 });
 const result=await executeMonthlyCompanyAccrual(stub.q,{companyId:'c-1',actorId:'a-1',month:'2026-01'});
 assert.equal(result.credited,1);
 assert.equal(inserted.length,1);
 assert.equal(stub.stats().maxConcurrent,1);
 assert.ok(stub.stats().count>=5);
});

test('lapseExpiredLeaveAndCompOff sequences balance and debit reads strictly one at a time',async()=>{
 const stub=singleFlightQuery(sql=>{
  if(sql.includes('FROM comp_off_requests'))return [];
  if(sql.includes('FROM leave_types'))return [{id:'lt-1',code:'EL',name:'Earned',expiry_months:12}];
  if(sql.includes('FROM leave_ledger')&&sql.includes("entry_type IN ('accrual','credit','opening')"))return [{id:'cr-1',employee_id:'e-1',days:5,effective_date:'2024-01-01'}];
  if(sql.includes('FROM leave_ledger WHERE company_id=? AND idempotency_key=?'))return [];
  if(sql.includes('SUM(days)'))return [{bal:5}];
  if(sql.includes('SUM(ABS(days))'))return [{used:2}];
  if(sql.startsWith('INSERT INTO leave_ledger'))return [];
  throw Error(`Unexpected SQL: ${sql}`);
 });
 const result=await lapseExpiredLeaveAndCompOff(stub.q,{companyId:'c-1',actorId:'a-1',asOfDate:'2026-01-01'});
 assert.equal(result.carryForwardDaysLapsed,3);
 assert.equal(stub.stats().maxConcurrent,1);
 assert.ok(stub.stats().count>=6);
});

test('payroll-site-signoff and payroll-manual avoid SQLite-only rowid and inattend_local_day SQL',()=>{
 const signoff=readFileSync(new URL('../server/payroll-site-signoff.js',import.meta.url),'utf8');
 const manual=readFileSync(new URL('../server/payroll-manual.js',import.meta.url),'utf8');
 const siteScope=readFileSync(new URL('../server/site-scope.js',import.meta.url),'utf8');
 assert.doesNotMatch(signoff,/\browid\b/i);
 assert.doesNotMatch(manual,/sealedTimeMatch|inattend_local_day/);
 assert.doesNotMatch(siteScope,/SELECT a\.site_id,inattend_local_day\(/);
});

test('portable punchMatchesPeriod and assertEmployeeSiteInstant resolve historical site timezone without SQL UDFs',async()=>{
 const q=async sql=>{
  if(sql.includes('FROM active_shift_rosters'))return [];
  if(sql.includes('FROM employee_assignments'))return [{site_id:'site-1',effective_from:'2020-01-01',effective_to:null,time_zone:'Asia/Kolkata'}];
  if(sql.includes('FROM site_time_zones'))return [];
  throw Error(`Unexpected SQL: ${sql}`);
 };
 // 2026-11-30T20:00:00Z is 2026-12-01 01:30 IST -> belongs to 2026-12, not 2026-11.
 assert.equal(await punchMatchesPeriod(q,'c-1','e-1','2026-11-30T20:00:00.000Z','2026-12'),true);
 assert.equal(await punchMatchesPeriod(q,'c-1','e-1','2026-11-30T20:00:00.000Z','2026-11'),false);
 assert.equal(await assertEmployeeSiteInstant(q,'c-1','e-1','2026-11-30T20:00:00.000Z',['site-1']),'2026-12-01');
 await assert.rejects(assertEmployeeSiteInstant(q,'c-1','e-1','2026-11-30T20:00:00.000Z',['other-site']),{status:404});
});

test('translateSqlForProvider rewrites MSSQL scalar subquery LIMIT clauses and skips string literals',()=>{
 const input="SELECT COALESCE((SELECT z.time_zone FROM site_time_zones z WHERE z.site_id=s.id ORDER BY z.effective_from DESC LIMIT 1), s.time_zone) AS tz, (SELECT sal.monthly_gross FROM employee_salary_structures sal WHERE sal.employee_id=e.id ORDER BY CASE sal.status WHEN 'Active' THEN 0 ELSE 1 END, sal.effective_from DESC LIMIT 1) AS gross, 'keep (SELECT 1 LIMIT 1)' AS literal_text FROM sites s LIMIT 25";
 const mssql=translateSqlForProvider('mssql',input);
 assert.match(mssql,/COALESCE\(\(SELECT TOP \(1\) z\.time_zone FROM site_time_zones z WHERE z\.site_id=s\.id ORDER BY z\.effective_from DESC\)/i);
 assert.match(mssql,/\(SELECT TOP \(1\) sal\.monthly_gross FROM employee_salary_structures sal WHERE sal\.employee_id=e\.id ORDER BY CASE sal\.status WHEN 'Active' THEN 0 ELSE 1 END, sal\.effective_from DESC\)/i);
 assert.match(mssql,/'keep \(SELECT 1 LIMIT 1\)'/);
 assert.match(mssql,/OFFSET 0 ROWS FETCH NEXT 25 ROWS ONLY$/i);
 assert.doesNotMatch(mssql.replace(/'[^']*'/g,''),/\bLIMIT\b/i);
 assert.equal(translateSqlForProvider('sqlite',input),input);
 assert.equal(translateSqlForProvider('postgres',input),input);
});

test('migration 0082 is paired for mssql/postgres, no-op on sqlite/mysql, and hardened against mismatched indexes',async()=>{
 assert.equal(externalCodeMappingsIndexesMigration.version,82);
 for(const provider of ['sqlite','mysql']){
  const seen=[];await externalCodeMappingsIndexesMigration.run(async sql=>seen.push(sql),provider);
  assert.deepEqual(seen,[]);
 }
 const msBatches=[];await externalCodeMappingsIndexesMigration.run(async sql=>msBatches.push(sql),'mssql');
 assert.equal(msBatches.length,2);
 for(const batch of msBatches){
  assert.match(batch,/^\s*SET QUOTED_IDENTIFIER ON;\s*SET ANSI_NULLS ON;/im);
  assert.match(batch,/DECLARE\s+@tbl\s+INT\s*=\s*OBJECT_ID\(N'dbo\.external_code_mappings',\s*N'U'\);\s*IF\s+@tbl\s+IS NULL\s+THROW 51000/i);
  assert.match(batch,/THROW 51000, 'Existing uq_ecm_/i);
  assert.doesNotMatch(batch,/\b(GRANT|REVOKE|DENY)\b/i);
 }
 const pgBatches=[];await externalCodeMappingsIndexesMigration.run(async sql=>pgBatches.push(sql),'postgres');
 assert.equal(pgBatches.length,2);
 assert.match(pgBatches[0],/uq_ecm_tenant_company_code[\s\S]*WHERE company_id IS NOT NULL/i);
 assert.match(pgBatches[1],/uq_ecm_tenant_default_code[\s\S]*WHERE company_id IS NULL/i);
});

test('migration 0083 stages read-only aggregate audit procs with REVOKE FROM public and no automatic grants',async()=>{
 assert.equal(auditOperatorProcsMigration.version,83);
 for(const provider of ['sqlite','mysql']){
  const seen=[];await auditOperatorProcsMigration.run(async sql=>seen.push(sql),provider);
  assert.deepEqual(seen,[]);
 }
 for(const provider of ['mssql','postgres']){
  const batches=[];await auditOperatorProcsMigration.run(async sql=>batches.push(sql),provider);
  const code=batches.join('\n').replace(/^--.*$/gm,'');
  assert.match(code,/inattend_audit_tenant_registry_summary/i);
  assert.match(code,/inattend_audit_flag_staging_summary/i);
  assert.match(code,provider==='mssql'?/WITH EXECUTE AS OWNER/i:/SECURITY DEFINER/i);
  assert.match(code,/REVOKE\s+(EXECUTE|ALL)/i);
  assert.doesNotMatch(code,/\bGRANT\s+/i);
  assert.doesNotMatch(code,/\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i);
 }
});

test('loadLocalDayMap and localDayExpr compute exact per-timezone dates without SQL UDFs and omit invalid zones',async()=>{
 const q=async()=>[{time_zone:'Asia/Kolkata'},{time_zone:'America/New_York'},{time_zone:'Invalid/Zone'}];
 // 2026-11-30T20:00:00Z -> 2026-12-01 in IST, 2026-11-30 in EST
 const map=await loadLocalDayMap(q,'c-1','2026-11-30T20:00:00.000Z');
 assert.equal(map.get('Asia/Kolkata'),'2026-12-01');
 assert.equal(map.get('America/New_York'),'2026-11-30');
 assert.equal(map.has('Invalid/Zone'),false);
 const expr=localDayExpr('s.time_zone',map);
 assert.equal(expr.sql,'CASE s.time_zone WHEN ? THEN ? WHEN ? THEN ? END');
 assert.deepEqual(expr.params,['Asia/Kolkata','2026-12-01','America/New_York','2026-11-30']);
 assert.deepEqual(localDayExpr('s.time_zone',new Map()),{sql:'NULL',params:[]});
});

test('migration 0086 stages module-flag operator procs with REVOKE FROM public and zero automatic grants',async()=>{
 assert.equal(flagOperatorProcsMigration.version,86);
 for(const provider of ['sqlite','mysql']){
  const seen=[];await flagOperatorProcsMigration.run(async sql=>seen.push(sql),provider);
  assert.deepEqual(seen,[]);
 }
 for(const provider of ['mssql','postgres']){
  const batches=[];await flagOperatorProcsMigration.run(async sql=>batches.push(sql),provider);
  const code=batches.join('\n').replace(/--.*$/gm,'');
  assert.match(code,/inattend_operator_flag_diff_summary/i);
  assert.match(code,provider==='mssql'?/WITH EXECUTE AS OWNER/i:/SECURITY DEFINER/i);
  assert.match(code,/REVOKE\s+(EXECUTE|ALL)/i);
  assert.doesNotMatch(code,/\bGRANT\s+/i);
  assert.doesNotMatch(code,/\b(UPDATE|DELETE|DROP)\b/i);
 }
});
