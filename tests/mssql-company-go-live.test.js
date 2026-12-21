import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {collectCompanyDatabaseEvidence,evaluateNoRlsCompanyGoLive} from '../server/mssql-company-go-live.js';
import {assertCompanyDatabaseStartupClosed} from '../server/mssql-company-startup.js';

const companyId='11111111-1111-4111-8111-111111111111';
const expected={companyId,server:'SQL',database:'company',databaseId:7,runtimeLogin:'run',bootstrapLogin:'boot'};
const target={server_name:'SQL',database_name:'company',database_id:7};
function fixtures({unverified=false,serverRole=false}={}){
 const adminQuery=async sql=>{
  if(sql.includes('SERVERPROPERTY'))return [{...target,metadata_visible:1,security_visible:1}];
  if(sql.includes('dbo.companies'))return [{id:companyId}];
  if(sql.includes('inattend_database_identity'))return [{company_id:companyId}];
  if(sql.includes('schema_migrations'))return Array.from({length:112},(_,i)=>i+1).filter(v=>v!==68).map(version=>({version}));
  if(sql.includes('security_policies'))return [{n:0}];
  if(sql.includes('sys.databases'))return [{is_trustworthy_on:0,is_db_chaining_on:0}];
  if(sql.includes('sys.columns'))return [{schema_name:'dbo',table_name:'employees',column_name:'id'}];
  if(sql.includes('sys.tables'))return [{schema_name:'dbo',table_name:'employees'}];
  throw Error('unexpected admin query');
 };
 const actor=login=>async(sql,args=[])=>{
  if(sql.includes('SERVERPROPERTY'))return [{...target,login_name:login,user_name:login,db_owner:0,sysadmin:0,db_control:0,schema_alter:0,create_table:0,...Object.fromEntries([...Array.from({length:7},(_,i)=>[`role_${i}`,serverRole&&i===0?1:0]),...Array.from({length:6},(_,i)=>[`server_${i}`,0]),...Array.from({length:4},(_,i)=>[`database_${i}`,0])])}];
  if(sql.includes('HAS_DBACCESS'))return [{allowed:0}];
  if(sql.includes('v.column_name'))return [{object_name:args[0],column_name:args[1],can_select:0}];
  return [{can_delete:unverified?null:0,can_alter:0,can_control:0,can_insert:0,can_update:0,can_select:0}];
 };
 return {expected,adminQuery,runtimeQuery:actor('run'),bootstrapQuery:actor('boot'),otherDatabases:['other']};
}

test('no-RLS gate collects identity and permission evidence but remains closed',async()=>{
 const evidence=await collectCompanyDatabaseEvidence(fixtures());
 assert.equal(evidence.runtime.tablePermissions,true);assert.equal(evidence.bootstrap.otherDatabasesDenied,true);
 const result=evaluateNoRlsCompanyGoLive([evidence]);
 assert.equal(result.checks.basicCompanyEvidence,true);assert.equal(result.ok,false);
 assert.equal(result.checks.bootstrapColumnPermissions,true);
 assert.equal(result.checks.independentInventory,false);
});

test('unknown permissions and invalid requests fail closed',async()=>{
 const evidence=await collectCompanyDatabaseEvidence(fixtures({unverified:true}));
 assert.equal(evidence.runtime.tablePermissions,false);assert.equal(evaluateNoRlsCompanyGoLive([evidence]).checks.basicCompanyEvidence,false);
 assert.equal((await collectCompanyDatabaseEvidence(fixtures({serverRole:true}))).runtime.restricted,false);
 await assert.rejects(collectCompanyDatabaseEvidence({...fixtures(),otherDatabases:['company']}));
 assert.equal(evaluateNoRlsCompanyGoLive([]).ok,false);
});

test('new startup mode cannot open while the production gate is incomplete',()=>{
 assert.doesNotThrow(()=>assertCompanyDatabaseStartupClosed({}));
 assert.throws(()=>assertCompanyDatabaseStartupClosed({DB_PROVIDER:'mssql',INATTEND_MSSQL_DATABASE_PER_COMPANY:'1'}),/startup is closed/);
 assert.throws(()=>assertCompanyDatabaseStartupClosed({DB_PROVIDER:'sqlite',INATTEND_MSSQL_DATABASE_PER_COMPANY:'1'}),/requires SQL Server/);
 assert.throws(()=>assertCompanyDatabaseStartupClosed({INATTEND_MSSQL_DATABASE_PER_COMPANY:'true'}),/Invalid/);
});

test('actual server startup stops at the new guard before opening a database',()=>{
 const run=spawnSync(process.execPath,['server/index.js'],{encoding:'utf8',timeout:10000,env:{...process.env,DB_PROVIDER:'mssql',NODE_ENV:'production',INATTEND_MSSQL_DATABASE_PER_COMPANY:'1',DATABASE_URL:'invalid-fixture-url',PORT:'0'}});
 assert.equal(run.status,1);assert.match(run.stderr,/database-per-company startup is closed/);
});
