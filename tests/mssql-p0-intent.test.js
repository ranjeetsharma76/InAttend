import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {newFixtureNames} from '../scripts/lib/mssql-p0-harness.mjs';
import {newP0Intent,validateP0Intent,writeP0Intent,readP0Intent,assertPartialP0Identity} from '../scripts/lib/mssql-p0-intent.mjs';

function sample(){const names=newFixtureNames();return newP0Intent({server:'local',names,files:[`C:\\data\\${names.database}.mdf`,`C:\\data\\${names.database}_log.ldf`]})}
test('intent has distinct preassigned SIDs and never accepts credential fields',()=>{
 const value=sample();assert.equal(new Set(Object.values(value.loginSids)).size,3);assert.equal(validateP0Intent(value),value);
 for(const bad of [{...value,password:'secret'},{...value,marker:'bad'},{...value,files:['C:\\data\\other.mdf',value.files[1]]},{...value,loginSids:{...value.loginSids,runtime:value.loginSids.bootstrap}}])assert.throws(()=>validateP0Intent(bad));
});
test('intent is persisted exclusively and round-trips without credentials',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'inattend-p0-intent-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const path=join(dir,'intent.json'),value=sample();await writeP0Intent(path,value);assert.deepEqual(await readP0Intent(path),value);await assert.rejects(writeP0Intent(path,value),error=>error.code==='EEXIST');
});
test('partial ownership requires the marker and exact SIDs for every existing login',()=>{
 const intent=sample(),observed={metadataVisible:true,server:intent.server,database:intent.names.database,databaseId:12,createdAt:'2026-12-19T10:15:00',owner:'mssql-p0-harness',runId:intent.names.database.slice('inattend_p0_'.length),marker:intent.marker,files:intent.files,loginSids:{migration:intent.loginSids.migration,bootstrap:null,runtime:null}};
 assert.equal(assertPartialP0Identity(intent,observed),true);
 for(const bad of [{...observed,metadataVisible:false},{...observed,marker:'b'.repeat(48)},{...observed,runId:'other'},{...observed,files:['C:\\wrong.mdf',intent.files[1]]},{...observed,loginSids:{...observed.loginSids,runtime:'0x'+'f'.repeat(32)}},{...observed,loginSids:{migration:intent.loginSids.migration}}])assert.throws(()=>assertPartialP0Identity(intent,bad));
});
