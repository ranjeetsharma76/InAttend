import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {newFixtureNames} from '../scripts/lib/mssql-p0-harness.mjs';
import {runP0Attempt} from '../scripts/lib/mssql-p0-attempt.mjs';
import {readP0Intent} from '../scripts/lib/mssql-p0-intent.mjs';

async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'inattend-p0-attempt-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const names=newFixtureNames(),calls=[],server='local',intentPath=join(dir,'intent.json'),probe=(candidatePath,knownPath)=>({knownExists:true,absentExists:false,parentExists:true,knownPath,candidatePath,parentPath:'C:\\data'});
 const data=probe(`C:\\data\\${names.database}.mdf`,'C:\\data\\model.mdf'),log=probe(`C:\\data\\${names.database}_log.ldf`,'C:\\data\\model.ldf');
 const facts={server,service:'MSSQLSERVER',database:'master',majorVersion:16,metadataVisible:true,canCreateDatabase:true,canManageLogins:true,sqlAuthenticationEnabled:true,customModelObjects:0,customModelPrincipals:0,customModelSchemas:0,unresolvedModelPermissions:0,databaseNameCollisions:0,loginNameCollisions:0,backupRestoreRequests:0,otherActiveUserRequests:0,otherUserSessions:0,freeBytes:300000000,dataFileProbe:data,logFileProbe:log};
 const adapter={preflight:async()=>facts,create:async()=>{calls.push('create');await readP0Intent(intentPath)},observe:async intent=>({metadataVisible:true,server,database:names.database,databaseId:12,createdAt:'2026-12-19T10:15:00',owner:'mssql-p0-harness',runId:names.database.slice('inattend_p0_'.length),marker:intent.marker,files:intent.files,loginSids:{...intent.loginSids}}),cleanup:async ({intent,observed})=>{calls.push('cleanup');assert.equal(observed.marker,intent.marker)},verifyCleanup:async()=>({server,metadataVisible:true,databases:0,logins:0,registeredFiles:0,dataFileProbe:data,logFileProbe:log})};
 return {calls,adapter,options:{names,server,intentPath,minFreeBytes:192*1024*1024,adapter,exercise:async()=>{calls.push('exercise');return 'ok'}}};
}
test('intent is durable before creation and cleanup evidence is required',async t=>{
 const f=await fixture(t);assert.deepEqual(await runP0Attempt(f.options),{result:'ok',cleanup:'0 leftovers'});assert.deepEqual(f.calls,['create','exercise','cleanup']);
});
test('partial creation triggers guarded cleanup and preserves failure',async t=>{
 const f=await fixture(t);f.adapter.create=async()=>{throw Error('synthetic create failure')};
 f.adapter.observe=async intent=>({metadataVisible:true,server:intent.server,database:intent.names.database,databaseId:12,createdAt:'2026-12-19T10:15:00',owner:'mssql-p0-harness',runId:intent.names.database.slice('inattend_p0_'.length),marker:intent.marker,files:intent.files,loginSids:{migration:intent.loginSids.migration,bootstrap:null,runtime:null}});
 await assert.rejects(runP0Attempt(f.options),/synthetic create failure/);assert.deepEqual(f.calls,['cleanup']);
});
test('unowned partial fixture is never dropped and never reported as clean',async t=>{
 const f=await fixture(t);f.adapter.create=async()=>{throw Error('synthetic failure')};f.adapter.observe=async()=>({metadataVisible:false});
 await assert.rejects(runP0Attempt(f.options),/cleanup is unverified/);assert.ok(!f.calls.includes('cleanup'));
});
test('cleanup metadata with leftover resources fails closed',async t=>{
 const f=await fixture(t);f.adapter.verifyCleanup=async()=>({server:'local',metadataVisible:true,databases:1,logins:0,registeredFiles:0});
 await assert.rejects(runP0Attempt(f.options),/cleanup is unverified/);
});
