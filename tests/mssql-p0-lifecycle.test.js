import test from 'node:test';
import assert from 'node:assert/strict';
import {newFixtureNames} from '../scripts/lib/mssql-p0-harness.mjs';
import {runP0Lifecycle} from '../scripts/lib/mssql-p0-lifecycle.mjs';

const probe=candidatePath=>({knownExists:true,absentExists:false,parentExists:true,knownPath:'C:\\model.mdf',candidatePath,parentPath:'C:\\'});
function fixture(){
 const names=newFixtureNames(),calls=[];
 const identity={names,server:'test',databaseId:12,createdAt:'2026-12-19',marker:'a'.repeat(48),files:['C:\\test.mdf','C:\\test.ldf'],loginSids:{migration:'0x01',bootstrap:'0x02',runtime:'0x03'}};
 const observed=()=>({server:'test',database:names.database,databaseId:12,createdAt:identity.createdAt,marker:identity.marker,files:[...identity.files],loginSids:{...identity.loginSids},metadataVisible:true});
 const facts={server:'test',service:'MSSQLSERVER',database:'master',majorVersion:16,metadataVisible:true,canCreateDatabase:true,canManageLogins:true,sqlAuthenticationEnabled:true,customModelObjects:0,customModelPrincipals:0,customModelSchemas:0,unresolvedModelPermissions:0,databaseNameCollisions:0,loginNameCollisions:0,backupRestoreRequests:0,otherActiveUserRequests:0,otherUserSessions:1,freeBytes:1000,dataFileProbe:probe(identity.files[0]),logFileProbe:probe(identity.files[1])};
 const control={preflight:async()=>{calls.push('preflight');return facts},createGuarded:async()=>{calls.push('create');return identity},observeIdentity:async()=>{calls.push('observe');return observed()},dropGuarded:async(_identity,evidence)=>{calls.push('drop');return {server:'test',database:names.database,names,ownershipEvidence:evidence,files:identity.files,metadataVisible:true,databases:0,logins:0,users:0,registeredFiles:0,dataFileProbe:probe(identity.files[0]),logFileProbe:probe(identity.files[1])}},close:async()=>calls.push('close')};
 const options={adapter:{openControl:async()=>control},names,expectedServer:'test',minFreeBytes:500,exercise:async()=>{calls.push('exercise');return 'ok'}};
 return {names,calls,identity,facts,control,options};
}

test('guarded lifecycle checks ownership before exercise and cleanup',async()=>{
 const f=fixture();assert.deepEqual(await runP0Lifecycle(f.options),{result:'ok',cleanup:'0 leftovers'});
 assert.deepEqual(f.calls,['preflight','create','observe','exercise','observe','drop','close']);
});
test('failed preflight prevents creation',async()=>{
 const f=fixture();f.facts.otherUserSessions=2;
 await assert.rejects(runP0Lifecycle(f.options),/other_user_sessions/);assert.deepEqual(f.calls,['preflight','close']);
});
test('exercise failure still triggers verified cleanup',async()=>{
 const f=fixture();f.options.exercise=async()=>{throw Error('test failed')};
 await assert.rejects(runP0Lifecycle(f.options),/test failed/);assert.deepEqual(f.calls,['preflight','create','observe','observe','drop','close']);
});
test('mismatched ownership prevents destructive cleanup',async()=>{
 const f=fixture();f.control.observeIdentity=async()=>({server:'unexpected'});
 await assert.rejects(runP0Lifecycle(f.options),/cleanup was not verified/);assert.ok(!f.calls.includes('drop'));assert.equal(f.calls.at(-1),'close');
});
test('unverified cleanup cannot report success',async()=>{
 const f=fixture();f.control.dropGuarded=async()=>({});
 await assert.rejects(runP0Lifecycle(f.options),/cleanup was not verified/);assert.equal(f.calls.at(-1),'close');
});
test('partial creation with no receipt never attempts unowned cleanup',async()=>{
 const f=fixture();f.control.createGuarded=async()=>{throw Error('connection lost')};
 await assert.rejects(runP0Lifecycle(f.options),/creation outcome is uncertain/);
 assert.ok(!f.calls.includes('drop'));assert.equal(f.calls.at(-1),'close');
});
test('a mismatched creation receipt is never used to delete resources',async()=>{
 const f=fixture();f.control.createGuarded=async()=>({...f.identity,server:'other'});
 await assert.rejects(runP0Lifecycle(f.options),/creation outcome is uncertain/);
 assert.ok(!f.calls.includes('drop'));
});
