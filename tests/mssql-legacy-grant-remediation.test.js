import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLegacyGrantRemediation,UNSAFE_V116_LEGACY_PROCS} from '../scripts/lib/mssql-legacy-grant-remediation.mjs';

const target={serverName:'SQLSERVER',database:'inattend',databaseId:9,schemaVersion:116,auditPrincipal:'company',principals:[{name:'runtime',sid:'1234'},{name:'company',sid:'5678'}]};
test('legacy grant remediation is target-pinned, audited and grants no replacement rights',()=>{
 const sql=buildLegacyGrantRemediation(target);
 assert.equal(UNSAFE_V116_LEGACY_PROCS.length,24);
 assert.match(sql,/BEGIN TRAN/);assert.match(sql,/SUSER_SID\(N'runtime'\)<>0x1234/);
 assert.match(sql,/security\.legacy_cleanup_grants_revoked/);assert.match(sql,/audit column update remains/i);
 assert.doesNotMatch(sql,/\bGRANT\s+(?:SELECT|EXECUTE|UPDATE|DELETE)/i);
 assert.doesNotMatch(sql,/CREATE\s+SECURITY\s+POLICY/i);
});
test('legacy grant remediation rejects invalid identities',()=>{
 for(const change of [{database:'db]; DROP DATABASE x'},{auditPrincipal:'other'},{principals:[{name:'a',sid:'bad'}]},{databaseId:4}])assert.throws(()=>buildLegacyGrantRemediation({...target,...change}),/Invalid legacy grant remediation/i);
});
