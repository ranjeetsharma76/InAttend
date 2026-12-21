import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {inspectFlagV6Signer} from '../scripts/lib/mssql-flag-v6-health.mjs';
import {createHash} from 'node:crypto';
import {flagMaintRollbackV6Migration,preflightFlagMaintRollbackV6,EXPECTED_FLAG_MAINT_V6_PROC_SHA256,EXPECTED_FLAG_MAINT_V6_OPERATOR_SHA256} from '../server/modules/attendance/flagMaintRollbackV6Migration.js';
import {migrations} from '../server/database.js';

const digest=value=>createHash('sha256').update(Buffer.from(value,'utf16le')).digest('hex');
test('0108 registers a paired additive migration with pinned procedure definitions',()=>{
 assert.equal(migrations.find(m=>m.version===108),flagMaintRollbackV6Migration);
 assert.ok(!migrations.some(m=>m.version===68));
 const v5=readFileSync(new URL('../migrations/mssql/0107_flag_rollback_snapshot_guard.sql',import.meta.url),'utf8');
 const v6=readFileSync(new URL('../migrations/mssql/0108_flag_rollback_v6.sql',import.meta.url),'utf8');
 const old=v5.match(/DECLARE @s NVARCHAR\(MAX\) = N'([\s\S]*?)';\s*EXEC sp_executesql @s;/)?.[1].replaceAll("''", "'");
 const insert=v6.match(/SET @source=REPLACE\(@source,@marker,N'([\s\S]*?)'\+@marker\);/)?.[1].replaceAll("''", "'");
 const wrapper=v6.match(/EXEC sys\.sp_executesql N'(CREATE PROCEDURE dbo\.inattend_fm_v6_operator_rollback[\s\S]*?)';/)?.[1].replaceAll("''", "'");
 assert.ok(old&&insert&&wrapper);
 const candidate=old.replace('CREATE PROCEDURE dbo.inattend_fm_v5_execute_rollback','CREATE PROCEDURE dbo.inattend_fm_v6_execute_rollback')
  .replace('LEN(v.id) > 64','DATALENGTH(v.id) > 128')
  .replace("IF ISNULL(HAS_PERMS_BY_NAME(N'dbo', N'SCHEMA', N'VIEW DEFINITION'), 0) <> 1","IF ISNULL(HAS_PERMS_BY_NAME(N'dbo', N'SCHEMA', N'VIEW DEFINITION'), 0) <> 1 OR ISNULL(HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION'),0)<>1")
  .replace('  -- Changed staged row MUST strictly advance row_version',insert+'  -- Changed staged row MUST strictly advance row_version');
 assert.equal(digest(candidate),EXPECTED_FLAG_MAINT_V6_PROC_SHA256);assert.equal(digest(wrapper),EXPECTED_FLAG_MAINT_V6_OPERATOR_SHA256);
 assert.match(v6,/DENY EXECUTE ON OBJECT::dbo\.inattend_fm_v6_execute_rollback TO public/);
 assert.match(v6,/REVOKE EXECUTE ON OBJECT::dbo\.inattend_fm_v6_operator_rollback FROM public/);
 assert.match(readFileSync(new URL('../migrations/postgres/0108_flag_rollback_v6.sql',import.meta.url),'utf8'),/SELECT 1/);
});
test('0108 preflight fails closed on invisible metadata and every object collision',async()=>{
 const clean={visible:1,proc_exists:0,operator_exists:0,cert_exists:0,signer_exists:0};
 await preflightFlagMaintRollbackV6(async()=>[clean]);
 for(const patch of [{visible:null},{visible:0},{proc_exists:1},{operator_exists:1},{cert_exists:1},{signer_exists:1},{proc_exists:null}])
  await assert.rejects(preflightFlagMaintRollbackV6(async()=>[{...clean,...patch}]),/requires visible metadata/);
 await assert.rejects(preflightFlagMaintRollbackV6(async()=>[]),/requires visible metadata/);
});
test('v6 signer health rejects ambiguous evidence and checks for unexpected signatures',async()=>{
 let query='';assert.equal(await inspectFlagV6Signer(async sql=>{query=sql;return [{cnt:1}]}),true);
 for(const rows of [[],[{cnt:0}],[{cnt:null}],[{cnt:'1'}],[{cnt:1},{cnt:1}]])assert.equal(await inspectFlagV6Signer(async()=>rows),false);
 assert.match(query,/cp\.thumbprint<>c\.thumbprint/);
 assert.match(query,/SCHEMA_NAME\(p\.major_id\)=N'dbo'/);
});
