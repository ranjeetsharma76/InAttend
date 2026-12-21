import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {V9_CUTOVER_DEFINITION} from '../scripts/lib/mssql-v9-cutover-definition.mjs';
import {FLAG_CUTOVER_V9_HASH,preflightFlagCutoverV9} from '../server/modules/attendance/flagCutoverV9Migration.js';
import {inspectFlagV9Signer} from '../scripts/lib/mssql-flag-v9-health.mjs';

test('0111 pins the signed cutover body and denies the prior entry point',()=>{
 const sql=readFileSync(new URL('../migrations/mssql/0111_flag_cutover_fk_guard.sql',import.meta.url),'utf8');
 assert.ok(sql.includes(`EXEC sys.sp_executesql N'${V9_CUTOVER_DEFINITION.replaceAll("'","''")}';`));
 assert.equal(createHash('sha256').update(Buffer.from(V9_CUTOVER_DEFINITION,'utf16le')).digest('hex'),FLAG_CUTOVER_V9_HASH);
 assert.ok(V9_CUTOVER_DEFINITION.indexOf('TABLOCKX,HOLDLOCK')<V9_CUTOVER_DEFINITION.indexOf('delete_referential_action=0'));
 assert.match(V9_CUTOVER_DEFINITION,/update_referential_action=0/);
 assert.match(V9_CUTOVER_DEFINITION,/is_not_for_replication=0/);
 assert.match(sql,/DENY EXECUTE ON OBJECT::dbo\.inattend_fm_v8_execute_cutover TO public/);
 assert.match(readFileSync(new URL('../migrations/postgres/0111_flag_cutover_fk_guard.sql',import.meta.url),'utf8'),/SELECT 1/i);
});
test('0111 preflight and signer health reject ambiguous metadata',async()=>{
 const safe={visible:1,proc_exists:0,cert_exists:0,signer_exists:0};await preflightFlagCutoverV9(async()=>[safe]);
 for(const key of Object.keys(safe))await assert.rejects(preflightFlagCutoverV9(async()=>[{...safe,[key]:key==='visible'?0:1}]));
 assert.equal(await inspectFlagV9Signer(async()=>[{cnt:1}]),true);
 for(const rows of [[],[{cnt:0}],[{cnt:null}],[{cnt:'1'}],[{cnt:1},{cnt:1}]])assert.equal(await inspectFlagV9Signer(async()=>rows),false);
});
