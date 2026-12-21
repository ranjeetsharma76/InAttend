import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {migrations} from '../server/database.js';
import {flagMaintCutoverV7Migration,preflightFlagMaintCutoverV7,FLAG_CUTOVER_V7_HASHES} from '../server/modules/attendance/flagMaintCutoverV7Migration.js';
import {inspectFlagV7Signer} from '../scripts/lib/mssql-flag-v7-health.mjs';

test('0109 is paired, registered, and denies the superseded direct checkpoint',()=>{
 assert.equal(migrations.find(m=>m.version===109),flagMaintCutoverV7Migration);
 const sql=readFileSync(new URL('../migrations/mssql/0109_flag_cutover_v7.sql',import.meta.url),'utf8');
 assert.match(sql,/DENY EXECUTE ON OBJECT::dbo\.inattend_fm_v2_record_checkpoint TO public/);
 assert.match(sql,/ALTER CERTIFICATE inattend_flag_cutover_v7_cert REMOVE PRIVATE KEY/);
 assert.match(sql,/ROLLBACK TRANSACTION/);
 for(const [name,hash] of Object.entries(FLAG_CUTOVER_V7_HASHES)){
  const fixture=name.endsWith('checkpoint')?'../scripts/lib/mssql-flag-checkpoint-candidate.sql':'../scripts/lib/mssql-flag-cutover-event-candidate.sql';
  let body=readFileSync(new URL(fixture,import.meta.url),'utf8');body=body.slice(body.indexOf('CREATE PROCEDURE')).trim().replace(/inattend_fixture_(?:flag_checkpoint|record_flag_cutover)/,name);
  assert.equal(createHash('sha256').update(Buffer.from(body,'utf16le')).digest('hex'),hash);
  assert.ok(sql.includes(body.replaceAll("'","''")));
 }
 assert.match(readFileSync(new URL('../migrations/postgres/0109_flag_cutover_v7.sql',import.meta.url),'utf8'),/SELECT 1/);
});
test('0109 preflight refuses invisible metadata and all target collisions',async()=>{
 const clean={visible:1,checkpoint_exists:0,cutover_exists:0,cert_exists:0,signer_exists:0};
 await preflightFlagMaintCutoverV7(async()=>[clean]);
 for(const change of [{visible:null},{visible:0},{checkpoint_exists:1},{cutover_exists:1},{cert_exists:1},{signer_exists:1},{signer_exists:null}])
  await assert.rejects(preflightFlagMaintCutoverV7(async()=>[{...clean,...change}]));
});
test('v7 signer health requires unambiguous positive evidence',async()=>{
 let observed='';
 assert.equal(await inspectFlagV7Signer(async sql=>{observed=sql;return [{cnt:1}]}),true);
 for(const rows of [[],[{cnt:0}],[{cnt:null}],[{cnt:'1'}],[{cnt:true}],[{cnt:1},{cnt:1}]])
  assert.equal(await inspectFlagV7Signer(async()=>rows),false);
 assert.match(observed,/cp\.thumbprint<>c\.thumbprint/);
 assert.match(observed,/cp\.major_id=OBJECT_ID\(N'dbo\.inattend_fm_v2_record_checkpoint'\)/);
 assert.match(observed,/SCHEMA_NAME\(p\.major_id\)=N'dbo'/);
 assert.match(observed,/p\.class=4 AND p\.major_id=dp\.principal_id/);
});
