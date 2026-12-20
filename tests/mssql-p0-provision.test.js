import test from 'node:test';
import assert from 'node:assert/strict';
import {newFixtureNames} from '../scripts/lib/mssql-p0-harness.mjs';
import {buildP0ProvisionSql} from '../scripts/lib/mssql-p0-provision.mjs';

function fixture(){
 const names=newFixtureNames(),probe=(candidatePath,knownPath)=>({knownExists:true,absentExists:false,parentExists:true,knownPath,candidatePath,parentPath:'C:\\data'});
 const facts={server:'local',service:'MSSQLSERVER',database:'master',majorVersion:16,metadataVisible:true,canCreateDatabase:true,canManageLogins:true,sqlAuthenticationEnabled:true,customModelObjects:0,customModelPrincipals:0,customModelSchemas:0,unresolvedModelPermissions:0,databaseNameCollisions:0,loginNameCollisions:0,backupRestoreRequests:0,otherActiveUserRequests:0,otherUserSessions:1,freeBytes:300000000,dataFileProbe:probe(`C:\\data\\${names.database}.mdf`,'C:\\data\\model.mdf'),logFileProbe:probe(`C:\\data\\${names.database}_log.ldf`,'C:\\data\\model.ldf')};
 return {names,server:'local',facts,minFreeBytes:192*1024*1024,marker:'a'.repeat(48),passwords:{migration:`T${'a'.repeat(40)}!a9`,bootstrap:`T${'b'.repeat(40)}!a9`,runtime:`T${'c'.repeat(40)}!a9`},loginSids:{migration:'0x'+'1'.repeat(32),bootstrap:'0x'+'2'.repeat(32),runtime:'0x'+'3'.repeat(32)}};
}
test('provision batch checks server, workload and file collisions before bounded creation',()=>{
 const f=fixture(),sql=buildP0ProvisionSql(f),create=sql.indexOf('CREATE DATABASE');
 for(const guard of ['STOP_INSTANCE','STOP_OTHER_SESSIONS','STOP_BACKUP_RESTORE','STOP_MODEL_VISIBILITY','STOP_MODEL_PRINCIPALS','STOP_MODEL_SCHEMAS','STOP_MODEL_PERMISSIONS','STOP_MODEL_FILE_IDENTITY','STOP_CAPACITY','STOP_DATA_VISIBILITY','STOP_LOG_VISIBILITY','STOP_DATA_FILE','STOP_LOG_FILE'])assert.ok(sql.indexOf(guard)>=0&&sql.indexOf(guard)<create,guard);
 for(const marker of ['inattend_p0_owner','inattend_p0_run_id','inattend_p0_marker'])assert.ok(sql.indexOf(marker)>create);
 assert.equal((sql.match(/CREATE LOGIN/g)||[]).length,3);assert.equal((sql.match(/CREATE USER/g)||[]).length,3);
 assert.ok(sql.includes('MAXSIZE=128MB')&&sql.includes('MAXSIZE=64MB'));
});
test('provision refuses ambiguous paths, unsafe credentials and busy preflight',()=>{
 const f=fixture();assert.throws(()=>buildP0ProvisionSql({...f,marker:'bad'}));
 assert.throws(()=>buildP0ProvisionSql({...f,passwords:{...f.passwords,runtime:f.passwords.bootstrap}}));
 assert.throws(()=>buildP0ProvisionSql({...f,loginSids:{...f.loginSids,runtime:f.loginSids.bootstrap}}));
 assert.throws(()=>buildP0ProvisionSql({...f,minFreeBytes:500}));
 assert.throws(()=>buildP0ProvisionSql({...f,facts:{...f.facts,otherUserSessions:2}}));
 assert.throws(()=>buildP0ProvisionSql({...f,facts:{...f.facts,dataFileProbe:{...f.facts.dataFileProbe,candidatePath:'C:\\data\\other.mdf'}}}));
});
test('scratch provision checks the target drive and keeps the sentinel probe',()=>{
 const f=fixture(),sentinel='C:\\data\\sentinel.txt';
 f.facts={...f.facts,locationKind:'scratch',scratchDrive:'C:\\',dataFileProbe:{...f.facts.dataFileProbe,knownPath:sentinel},logFileProbe:{...f.facts.logFileProbe,knownPath:sentinel}};
 const sql=buildP0ProvisionSql(f);assert.match(sql,/sys\.dm_os_enumerate_fixed_drives/);assert.ok(sql.includes('sentinel.txt'));
 assert.throws(()=>buildP0ProvisionSql({...f,facts:{...f.facts,scratchDrive:'D:\\'}}));
});
