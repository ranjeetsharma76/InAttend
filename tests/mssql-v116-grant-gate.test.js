import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMssqlGrantsSql,RUN_SCOPED_LEGACY_CLEANUP_PROCS} from '../scripts/generate-mssql-grants.mjs';
import {SINGLE_ORG_WORKFLOW_GRANTS} from '../scripts/lib/mssql-single-org-grant-candidate.mjs';

test('unverified v116 cleanup grants stay out of both runtime candidates',()=>{
 const sql=buildMssqlGrantsSql({bootPrincipal:'fixture_boot',runPrincipal:'fixture_run'});
 assert.equal(RUN_SCOPED_LEGACY_CLEANUP_PROCS.length,24);
 for(const name of RUN_SCOPED_LEGACY_CLEANUP_PROCS){
  assert.ok(!sql.includes(`GRANT EXECUTE ON OBJECT::dbo.${name} TO`),name);
  assert.ok(!SINGLE_ORG_WORKFLOW_GRANTS.EXECUTE.includes(name),name);
 }
});
