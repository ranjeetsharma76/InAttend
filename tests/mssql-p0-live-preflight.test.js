import test from 'node:test';
import assert from 'node:assert/strict';
import {newFixtureNames} from '../scripts/lib/mssql-p0-harness.mjs';
import {collectP0Preflight} from '../scripts/lib/mssql-p0-live-preflight.mjs';
import {mkdir,writeFile,rm} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {resolve,join} from 'node:path';

const metadata=()=>({server:'local',service:'MSSQLSERVER',database:'master',majorVersion:16,modelSecurity:1,modelDefinition:1,canCreateDatabase:1,canManageLogins:1,sqlAuthenticationEnabled:1,customModelObjects:0,customModelPrincipals:0,customModelSchemas:0,unresolvedModelPermissions:0,databaseNameCollisions:0,loginNameCollisions:0,otherUserSessions:0,otherActiveUserRequests:0,backupRestoreRequests:0,dataKnown:'C:\\data\\model.mdf',logKnown:'C:\\data\\model.ldf',freeBytes:300000000});
const encode=x=>'P0JSON:'+JSON.stringify(x)+'\n';
test('live preflight rejects missing or incomplete probe evidence and checks all results',async()=>{
 const names=newFixtureNames(),queries=[],m=metadata();
 const execute=async sql=>{queries.push(sql);return encode(queries.length===1?m:{knownExists:1,candidateExists:0,parentExists:1})};
 const facts=await collectP0Preflight(names,{server:'local',minFreeBytes:192*1024*1024,execute});
 assert.equal(facts.dataFileProbe.absentExists,false);assert.equal(queries.length,3);
 assert.ok(queries.every(sql=>sql.includes('STOP_OTHER_SESSIONS')));
 await assert.rejects(collectP0Preflight(names,{server:'local',minFreeBytes:1,execute:async()=>''}),/Incomplete/);
 let count=0;await assert.rejects(collectP0Preflight(names,{server:'local',minFreeBytes:1,execute:async()=>encode(++count===1?m:{knownExists:1,candidateExists:null,parentExists:1})}),/incomplete/);
});
test('scratch preflight requires the dedicated directory and owned sentinel',async t=>{
 const root=resolve('.inattend-p0-fixtures'),directory=join(root,'probe-'+randomBytes(8).toString('hex'));
 await mkdir(root,{recursive:true});await mkdir(directory);t.after(()=>rm(directory,{recursive:true,force:true}));
 const sentinel=join(directory,'sentinel.txt');await writeFile(sentinel,'synthetic fixture visibility probe\n');
 const names=newFixtureNames(),m=metadata();let calls=0;
 const execute=async()=>encode(++calls===1?m:{knownExists:1,candidateExists:0,parentExists:1});
 const facts=await collectP0Preflight(names,{server:'local',minFreeBytes:1,execute,scratch:{directory,sentinel}});
 assert.equal(facts.locationKind,'scratch');assert.equal(facts.dataFileProbe.knownPath,sentinel);assert.equal(facts.logFileProbe.knownPath,sentinel);
 await assert.rejects(collectP0Preflight(names,{server:'local',minFreeBytes:1,execute,scratch:{directory:root,sentinel}}),/scratch location/);
 await writeFile(sentinel,'unexpected');await assert.rejects(collectP0Preflight(names,{server:'local',minFreeBytes:1,execute,scratch:{directory,sentinel}}),/ownership/);
});
