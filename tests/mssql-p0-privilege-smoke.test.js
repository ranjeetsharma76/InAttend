import test from 'node:test';
import assert from 'node:assert/strict';
import {newFixtureNames} from '../scripts/lib/mssql-p0-harness.mjs';
import {newP0Intent} from '../scripts/lib/mssql-p0-intent.mjs';
import {runP0PrivilegeSmoke} from '../scripts/lib/mssql-p0-privilege-smoke.mjs';

test('restricted fixture permission smoke guards each query and closes all pools',async()=>{
 const names=newFixtureNames(),intent=newP0Intent({server:'local',names,files:[`C:\\data\\${names.database}.mdf`,`C:\\data\\${names.database}_log.ldf`]});
 const observed={metadataVisible:true,server:'local',database:names.database,databaseId:11,createdAt:'2026-12-19T10:15:00',owner:'mssql-p0-harness',runId:names.database.slice('inattend_p0_'.length),marker:intent.marker,files:intent.files,loginSids:{...intent.loginSids}};
 const passwords={migration:`T${'a'.repeat(40)}!a9`,bootstrap:`T${'b'.repeat(40)}!a9`,runtime:`T${'c'.repeat(40)}!a9`},queries=[],closed=[];
 class Pool{constructor(config){this.config=config}async connect(){}async close(){closed.push(this.config.user)}request(){return {query:async sql=>{queries.push(sql);if(sql.includes('DELETE FROM'))throw Object.assign(new Error('denied'),{number:229});if(sql.includes('IS_ROLEMEMBER')){const owner=this.config.user===names.migration?1:0;return {recordset:[{isOwner:owner,canCreate:owner}]}}if(sql.includes('canDelete'))return {recordset:[{canRead:1,canDelete:0,rowCount:1}]};return {recordset:[]}}}}}
 const result=await runP0PrivilegeSmoke({intent,observed,passwords,driver:{ConnectionPool:Pool}});
 assert.equal(result.deleteDenied,true);assert.equal(closed.length,3);assert.ok(queries.every(sql=>sql.includes('Fixture marker mismatch')));
});
