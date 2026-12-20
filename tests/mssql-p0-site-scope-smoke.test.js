import test from 'node:test';
import assert from 'node:assert/strict';
import {newFixtureNames} from '../scripts/lib/mssql-p0-harness.mjs';
import {newP0Intent} from '../scripts/lib/mssql-p0-intent.mjs';
import {runP0SiteScopeSmoke} from '../scripts/lib/mssql-p0-site-scope-smoke.mjs';

test('site-scope fixture refuses invalid ownership before opening a connection',async()=>{
 const names=newFixtureNames(),intent=newP0Intent({server:'local',names,files:[`C:\\data\\${names.database}.mdf`,`C:\\data\\${names.database}_log.ldf`]});
 const observed={metadataVisible:true,server:'local',database:names.database,databaseId:11,createdAt:'2026-12-19T10:15:00',owner:'mssql-p0-harness',runId:names.database.slice('inattend_p0_'.length),marker:'b'.repeat(48),files:intent.files,loginSids:{...intent.loginSids}};
 let opened=false;class Pool{constructor(){opened=true}}
 await assert.rejects(runP0SiteScopeSmoke({intent,observed,passwords:{},driver:{ConnectionPool:Pool,Transaction:class{},Request:class{}}}),/ownership/);assert.equal(opened,false);
});
