import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {V8_OPERATOR_DEFINITIONS} from '../scripts/lib/mssql-v8-operator-definitions.mjs';
import {FLAG_OPERATOR_V8_HASHES,preflightFlagOperatorV8} from '../server/modules/attendance/flagOperatorV8Migration.js';
import {inspectFlagV8Signer} from '../scripts/lib/mssql-flag-v8-health.mjs';

test('0110 signs the exact guarded procedure definitions and denies superseded entry points',()=>{
 const sql=readFileSync(new URL('../migrations/mssql/0110_flag_operator_uuid_guard.sql',import.meta.url),'utf8');
 for(const [name,body] of Object.entries(V8_OPERATOR_DEFINITIONS)){
  assert.ok(sql.includes(`EXEC sys.sp_executesql N'${body.replaceAll("'","''")}';`));
  assert.equal(createHash('sha256').update(Buffer.from(body,'utf16le')).digest('hex'),FLAG_OPERATOR_V8_HASHES[name]);
  assert.match(body,/DATALENGTH\(@\w+\)<>72/);
  assert.match(body,/THROW 51301/);
 }
 for(const name of ['inattend_fm_v7_record_checkpoint','inattend_fm_v7_execute_cutover','inattend_fm_v6_operator_rollback'])
  assert.ok(sql.includes(`DENY EXECUTE ON OBJECT::dbo.${name} TO public`));
 assert.match(readFileSync(new URL('../migrations/postgres/0110_flag_operator_uuid_guard.sql',import.meta.url),'utf8'),/SELECT 1/i);
});

test('0110 preflight requires visible metadata and no object collisions',async()=>{
 const safe={visible:1,checkpoint_exists:0,cutover_exists:0,rollback_exists:0,cert_exists:0,signer_exists:0};
 await preflightFlagOperatorV8(async()=>[safe]);
 for(const key of Object.keys(safe))await assert.rejects(preflightFlagOperatorV8(async()=>[{...safe,[key]:key==='visible'?0:1}]));
 await assert.rejects(preflightFlagOperatorV8(async()=>[]));
});

test('v8 signer health requires a single unambiguous positive result',async()=>{
 assert.equal(await inspectFlagV8Signer(async()=>[{cnt:1}]),true);
 for(const rows of [[],[{cnt:0}],[{cnt:null}],[{cnt:'1'}],[{cnt:1},{cnt:1}]])
  assert.equal(await inspectFlagV8Signer(async()=>rows),false);
});
