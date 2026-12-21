import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {scopedPasswordResetMigration} from '../server/modules/attendance/scopedPasswordResetMigration.js';
import {SINGLE_ORG_WORKFLOW_GRANTS} from '../scripts/lib/mssql-single-org-grant-candidate.mjs';

test('scoped reset migration is additive and requires company scope before deletion',async()=>{
 const sql=await readFile(new URL('../migrations/mssql/0113_scoped_password_reset_invalidation.sql',import.meta.url),'utf8');
 assert.equal(scopedPasswordResetMigration.version,113);
 assert.ok(sql.indexOf('inattend_company_scope_authorized(@company_id)')<sql.indexOf('DELETE FROM dbo.password_reset_tokens'));
 assert.match(sql,/REVOKE EXECUTE ON OBJECT::dbo\.inattend_scoped_invalidate_password_resets FROM public/);
 assert.match(sql,/ALTER CERTIFICATE inattend_scoped_reset_cert REMOVE PRIVATE KEY/);
 assert.ok(SINGLE_ORG_WORKFLOW_GRANTS.EXECUTE.includes('inattend_scoped_invalidate_password_resets'));
 assert.ok(!SINGLE_ORG_WORKFLOW_GRANTS.EXECUTE.includes('inattend_invalidate_password_resets'));
 const calls=[];await scopedPasswordResetMigration.run(async sql=>calls.push(sql),'sqlite');assert.equal(calls.length,0);
});
