import test from 'node:test';
import assert from 'node:assert/strict';
import {newFixtureNames} from '../scripts/lib/mssql-p0-harness.mjs';
import {newP0Intent} from '../scripts/lib/mssql-p0-intent.mjs';
import {migrateP0Fixture} from '../scripts/lib/mssql-p0-migrate.mjs';

function fixture(){
 const names=newFixtureNames(),intent=newP0Intent({server:'local',names,files:[`C:\\data\\${names.database}.mdf`,`C:\\data\\${names.database}_log.ldf`]});
 const observed={metadataVisible:true,server:'local',database:names.database,databaseId:11,createdAt:'2026-12-19T10:15:00',owner:'mssql-p0-harness',runId:names.database.slice('inattend_p0_'.length),marker:intent.marker,files:intent.files,loginSids:{...intent.loginSids}},calls=[];
 class Pool{async connect(){}async close(){calls.push('close')}}
 class Transaction{async begin(){calls.push('begin')}async commit(){calls.push('commit')}async rollback(){calls.push('rollback')}}
 class Request{input(){return this}async query(sql){calls.push(sql.includes('Fixture identity mismatch')?'guard':'sql');return {recordset:[]}}}
 return {intent,observed,calls,driver:{ConnectionPool:Pool,Transaction,Request},passwords:{migration:`T${'a'.repeat(40)}!a9`},baseline:['CREATE TABLE test (id int)'],steps:[{version:142,name:'test',statements:[]}],inspect:async()=>({ok:true,checks:Array(45).fill({})})};
}
test('fixture migration checks identity in every pinned transaction',async()=>{
 const f=fixture();assert.deepEqual(await migrateP0Fixture(f),{schemaVersion:142,schemaHealthChecks:45});
 for(let i=0;i<f.calls.length;i++)if(f.calls[i]==='begin')assert.equal(f.calls[i+1],'guard');
 assert.equal(f.calls.at(-1),'close');
});
test('fixture migration refuses deferred 0068 and wrong ownership before connecting',async()=>{
 const f=fixture();await assert.rejects(migrateP0Fixture({...f,steps:[{version:68},{version:142}]}),/0068/);assert.deepEqual(f.calls,[]);
 await assert.rejects(migrateP0Fixture({...f,observed:{...f.observed,marker:'b'.repeat(48)}}),/ownership/);assert.deepEqual(f.calls,[]);
});
test('fixture migration rejects incomplete schema health verification',async()=>{
 const f=fixture();await assert.rejects(migrateP0Fixture({...f,inspect:async()=>({ok:true,checks:Array(44).fill({})})}),/45 checks/);assert.equal(f.calls.at(-1),'close');
});
test('P0 fixture expected version matches live registered migration set without drift',async()=>{
 const {openDatabase}=await import('../server/database.js');
 const db=await openDatabase({provider:'sqlite',sqlitePath:':memory:'});
 try{
  const f=fixture();
  const res=await migrateP0Fixture({...f,steps:[{version:db.schemaVersion,name:'latest',statements:[]}]});
  assert.equal(res.schemaVersion,db.schemaVersion);
  await assert.rejects(migrateP0Fixture({...f,steps:[{version:db.schemaVersion-1,name:'stale',statements:[]}]}),/invalid or includes deferred 0068/);
 }finally{await db.close();}
});
