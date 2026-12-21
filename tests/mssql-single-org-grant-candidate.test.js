import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSingleOrgGrantCandidate,SINGLE_ORG_WORKFLOW_GRANTS} from '../scripts/lib/mssql-single-org-grant-candidate.mjs';

test('single organization grant candidate stays object-scoped and omits DELETE and DDL',()=>{
 const sql=buildSingleOrgGrantCandidate({runtime:'inattend_run',bootstrap:'inattend_boot'});
 assert.ok(sql.length>30);
 assert.ok(sql.every(x=>/^GRANT (SELECT|INSERT|UPDATE|EXECUTE|VIEW DEFINITION)(?: \(\[password_hash\]\))? ON OBJECT::dbo\.\[[A-Za-z0-9_]+\] TO \[inattend_(run|boot)\];$/.test(x)));
 assert.equal(new Set(sql).size,sql.length);
 assert.ok(sql.includes('GRANT SELECT ON OBJECT::dbo.[active_shift_rosters] TO [inattend_run];'));
 assert.ok(sql.includes('GRANT UPDATE ([password_hash]) ON OBJECT::dbo.[users] TO [inattend_run];'));
 assert.ok(!sql.some(x=>/\b(DELETE|ALTER|CONTROL)\b/.test(x)));
 assert.ok(!sql.some(x=>/^GRANT (SELECT|INSERT|UPDATE|DELETE) ON OBJECT::dbo\.\[(users|sessions|employees)\] TO \[inattend_boot\]/.test(x)));
 assert.ok(SINGLE_ORG_WORKFLOW_GRANTS.SELECT.includes('api_idempotency_keys'));
 assert.ok(!sql.some(x=>x.includes('inattend_bootstrap_setup_state')));
 assert.ok(buildSingleOrgGrantCandidate({runtime:'inattend_run',bootstrap:'inattend_boot',includeSetupState:true}).some(x=>x.includes('inattend_bootstrap_setup_state')));
});

test('grant candidate rejects unsafe or identical principals',()=>{
 for(const runtime of ['x]; DROP DATABASE x;--','',null])assert.throws(()=>buildSingleOrgGrantCandidate({runtime,bootstrap:'boot'}));
 assert.throws(()=>buildSingleOrgGrantCandidate({runtime:'Run',bootstrap:'run'}));
 assert.throws(()=>buildSingleOrgGrantCandidate({runtime:'run',bootstrap:'boot',includeSetupState:'1'}));
});
