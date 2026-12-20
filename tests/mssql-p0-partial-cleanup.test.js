import test from 'node:test';
import assert from 'node:assert/strict';
import {newFixtureNames} from '../scripts/lib/mssql-p0-harness.mjs';
import {newP0Intent} from '../scripts/lib/mssql-p0-intent.mjs';
import {buildPartialP0Cleanup} from '../scripts/lib/mssql-p0-partial-cleanup.mjs';

test('partial cleanup is built only from matching intent and observed ownership',()=>{
 const names=newFixtureNames(),intent=newP0Intent({server:'local',names,files:[`C:\\data\\${names.database}.mdf`,`C:\\data\\${names.database}_log.ldf`]});
 const observed={metadataVisible:true,server:'local',database:names.database,databaseId:11,createdAt:'2026-12-19T10:15:00',owner:'mssql-p0-harness',runId:names.database.slice('inattend_p0_'.length),marker:intent.marker,files:intent.files,loginSids:{migration:intent.loginSids.migration,bootstrap:null,runtime:null}};
 const result=buildPartialP0Cleanup(intent,observed);
 assert.equal(result.params.dataFile,intent.files[0]);assert.equal(result.params.createdAt,observed.createdAt);
 assert.ok(result.sql.indexOf('Fixture marker mismatch')<result.sql.indexOf('DROP DATABASE'));
 assert.throws(()=>buildPartialP0Cleanup(intent,{...observed,marker:'b'.repeat(48)}));
 assert.throws(()=>buildPartialP0Cleanup(intent,{...observed,loginSids:{...observed.loginSids,runtime:'0x'+'f'.repeat(32)}}));
});
