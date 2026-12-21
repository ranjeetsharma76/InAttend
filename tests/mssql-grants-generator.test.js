import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMssqlGrantsSql,
  BOOT_DISCOVERY_PROCS,
  RUN_SESSION_PROCS,
  RUN_SIGNED_ZDEL_PROCS,
  RUN_SIGNED_TIER4_PROCS,
  AUDIT_PROCS,
} from '../scripts/generate-mssql-grants.mjs';

test('grants generator emits least-privilege SQL with zero DELETE, zero DDL, and distinct principals', () => {
  assert.throws(() => buildMssqlGrantsSql({ bootPrincipal: 'same', runPrincipal: 'same' }), /distinct/);
  assert.throws(() => buildMssqlGrantsSql({ bootPrincipal: 'bad;DROP', runPrincipal: 'run1' }), /Invalid SQL Server identifier/);

  const sql = buildMssqlGrantsSql({
    bootPrincipal: 'inattend_boot',
    runPrincipal: 'inattend_run_a',
    auditPrincipal: 'inattend_audit',
    includeSftp: true,
    includeSetupGrant: true,
  });
  assert.match(sql, /^-- REVIEW ONLY:/);
  assert.doesNotMatch(sql, /GRANT\s+SELECT,\s*INSERT,\s*UPDATE\s+ON\s+SCHEMA::dbo/i);
  assert.match(sql, /REVOKE SELECT, INSERT, UPDATE ON SCHEMA::dbo FROM \[inattend_run_a\]/);
  assert.match(sql, /No verified tables/);
  assert.match(sql, /SET QUOTED_IDENTIFIER ON;/);
  const noComments = sql.replace(/--.*$/gm, '');
  assert.doesNotMatch(noComments, /\bGRANT\b[^\n]*\bDELETE\b/i);
  assert.doesNotMatch(noComments, /db_owner/i);
  assert.doesNotMatch(noComments, /\bDENY\b[^\n]*\bREVOKE\b/i);
  for (const p of BOOT_DISCOVERY_PROCS) assert.match(sql, new RegExp(`GRANT EXECUTE ON OBJECT::dbo\\.${p} TO \\[inattend_boot\\];`));
  for (const p of RUN_SESSION_PROCS) {
    assert.match(sql, new RegExp(`GRANT EXECUTE ON OBJECT::dbo\\.${p} TO \\[inattend_run_a\\];`));
  }
  for (const p of [...RUN_SIGNED_ZDEL_PROCS, ...RUN_SIGNED_TIER4_PROCS]) {
    assert.doesNotMatch(noComments, new RegExp(`GRANT EXECUTE ON OBJECT::dbo\\.${p} TO \\[inattend_run_a\\];`));
  }
  for (const p of AUDIT_PROCS) assert.match(sql, new RegExp(`GRANT EXECUTE ON OBJECT::dbo\\.${p} TO \\[inattend_audit\\];`));
  assert.match(sql, /inattend_sftp_tenant_members/);
  assert.match(sql, /GRANT SELECT ON OBJECT::dbo\.inattend_resolved_tenant TO \[inattend_run_a\]/);
  assert.match(sql, /-- REVOKE EXECUTE ON OBJECT::dbo\.inattend_bootstrap_setup_state FROM \[inattend_run_a\];/);
});

test('runtime grants include only verified scoped tables and reject excluded or malformed names',()=>{
  const base={bootPrincipal:'boot',runPrincipal:'run'};
  const sql=buildMssqlGrantsSql({...base,scopeCoverage:{verifiedTables:['sites','sessions']}});
  assert.match(sql,/GRANT SELECT, INSERT, UPDATE ON OBJECT::dbo\.\[sites\] TO \[run\]/);
  assert.match(sql,/GRANT SELECT, INSERT, UPDATE ON OBJECT::dbo\.\[sessions\] TO \[run\]/);
  assert.doesNotMatch(sql,/GRANT SELECT, INSERT, UPDATE ON OBJECT::dbo\.\[companies\]/);
  for(const table of ['inattend_bootstrap_counters','inattend_company_tenants','sites]; DROP TABLE users'])
    assert.throws(()=>buildMssqlGrantsSql({...base,scopeCoverage:{verifiedTables:[table]}}),/Invalid verified table/);
});
