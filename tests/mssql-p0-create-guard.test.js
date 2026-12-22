import test from 'node:test';
import assert from 'node:assert/strict';
import {newFixtureNames} from '../scripts/lib/mssql-p0-harness.mjs';
import {buildP0CreationGuardSql} from '../scripts/lib/mssql-p0-create-guard.mjs';

test('creation guard contains all fixture name and original workload checks',()=>{
 const names=newFixtureNames(),sql=buildP0CreationGuardSql(names,'DESKTOP-RANBAN');
 for(const name of Object.values(names))assert.ok(sql.includes(name));
 for(const reason of ['STOP_INSTANCE','STOP_PERMISSIONS','STOP_DATABASE_COLLISION','STOP_LOGIN_COLLISION','STOP_OTHER_SESSIONS','STOP_OTHER_REQUESTS','STOP_BACKUP_RESTORE'])assert.ok(sql.includes(reason));
 const idle=buildP0CreationGuardSql(names,'LOCALHOST',{allowIdleMasterSessions:true});
 assert.match(idle,/DB_NAME\(database_id\).*master/);assert.match(idle,/STOP_OTHER_REQUESTS/);assert.match(idle,/STOP_BACKUP_RESTORE/);
 assert.match(sql,/session_id<>@@SPID\)>1/);
 assert.match(sql,/command LIKE 'BACKUP%'.*command LIKE 'RESTORE%'/);
 assert.doesNotMatch(sql,/CREATE DATABASE|CREATE LOGIN|DROP DATABASE|DROP LOGIN/);
});
test('creation guard refuses arbitrary identifiers and server names',()=>{
 const names=newFixtureNames();
 assert.throws(()=>buildP0CreationGuardSql({...names,database:'master'},'DESKTOP-RANBAN'));
 assert.throws(()=>buildP0CreationGuardSql(names,"unsafe';DROP"));
});
