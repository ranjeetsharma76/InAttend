import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scopedSessionRevocationMigration} from '../server/modules/attendance/scopedSessionRevocationMigration.js';
import {RUN_SESSION_PROCS} from '../scripts/generate-mssql-grants.mjs';

test('0096 signs scoped caller session revocation without runtime DELETE grants',async()=>{
 assert.equal(scopedSessionRevocationMigration.version,96);
 const sql=readFileSync(new URL('../migrations/mssql/0096_scoped_session_revocation.sql',import.meta.url),'utf8');
 for(const proc of RUN_SESSION_PROCS){assert.match(sql,new RegExp(`CREATE OR ALTER PROCEDURE dbo\\.${proc}`));assert.match(sql,new RegExp(`ADD SIGNATURE TO OBJECT::dbo\\.${proc}`));}
 assert.match(sql,/inattend_company_scope_authorized/);
 assert.match(sql,/REVOKE CONNECT FROM inattend_session_zdel_signer/);
 assert.match(sql,/pvt_key_encryption_type=N'NA'/);
 assert.match(sql,/ALTER CERTIFICATE inattend_session_zdel_cert REMOVE PRIVATE KEY/);
 assert.doesNotMatch(sql,/WITH EXECUTE AS OWNER/i);
 const calls=[];await scopedSessionRevocationMigration.run(async q=>calls.push(q),'sqlite');assert.equal(calls.length,0);
});
