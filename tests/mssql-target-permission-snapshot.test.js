import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLocalPermissionSnapshot} from '../scripts/lib/mssql-target-permission-snapshot.mjs';

const config={serverName:'SQLSERVER',database:'inattend',databaseId:9,principals:[{name:'runtime',sid:'abcd'},{name:'bootstrap',sid:'1234'}]};
test('local permission snapshot pins target and inspects grants and impersonation without mutating permissions',()=>{
 const sql=buildLocalPermissionSnapshot(config);
 assert.match(sql,/SUSER_SID\(N'runtime'\)<>0xabcd/);
 assert.match(sql,/EXECUTE AS LOGIN=N'runtime'/);assert.match(sql,/REVERT/);
 assert.match(sql,/inattend_delete_external_code_mapping/);assert.match(sql,/inattend_scoped_delete_external_code_mapping/);
 assert.match(sql,/IMPERSONATE/);const code=sql.replace(/N?'(?:''|[^'])*'/g,"''");assert.doesNotMatch(code,/\b(?:GRANT|REVOKE|ALTER|DROP|CREATE)\s+(?:ROLE|LOGIN|USER|TABLE|PROCEDURE|EXECUTE)\b/i);
});
test('local permission snapshot rejects invalid and duplicate principals',()=>{
 for(const patch of [{database:'db; DROP DATABASE x'},{principals:[{name:'x',sid:'xyz'}]},{principals:[{name:'same',sid:'ab'},{name:'SAME',sid:'cd'}]}])assert.throws(()=>buildLocalPermissionSnapshot({...config,...patch}),/Invalid local target/i);
});
