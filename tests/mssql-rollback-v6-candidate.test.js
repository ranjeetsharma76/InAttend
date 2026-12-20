import test from 'node:test';
import assert from 'node:assert/strict';
import {buildRollbackV6CandidateSql} from '../scripts/lib/mssql-rollback-v6-candidate.mjs';

test('fixture-only rollback candidate pins the source, closes known gaps and stays denied',()=>{
 const sql=buildRollbackV6CandidateSql();
 assert.match(sql,/HASHBYTES\('SHA2_256',@source\)/);
 assert.match(sql,/v\.row_version < p\.row_version/);
 assert.match(sql,/DATALENGTH\(v\.id\) > 128/);
 assert.match(sql,/HAS_PERMS_BY_NAME\(DB_NAME\(\),N''DATABASE'',N''VIEW DEFINITION''\)/);
 assert.match(sql,/DENY EXECUTE ON OBJECT::dbo\.inattend_fm_v6_execute_rollback TO public/);
 assert.match(sql,/REMOVE PRIVATE KEY/);
 assert.doesNotMatch(sql,/GRANT\s+DELETE|GRANT\s+EXECUTE/i);
});
