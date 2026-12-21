import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectMssqlEffectivePermissions, inspectMssqlConfiguredPrincipals } from '../scripts/lib/mssql-effective-permissions.mjs';
import { assessCompanyInventory, inspectMssqlCompanyInventory, validateMssqlCompanyConnections } from '../scripts/lib/mssql-company-inventory.mjs';
import mssql from 'mssql';

const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
function queries({owner=0,canDelete=0,impersonate=0,loginImpersonate=0,serverVisible=1,flagExecute=0,checkpointExecute=0,cutoverExecute=0,hasScope=1,canSelect=1,canInsert=0,canUpdate=0,table='sites',rootFilter=null,runtimeName='run',server='local'}={}){
 const admin=async sql=>sql.includes('VIEW DEFINITION')?[{server_name:'local',db_name:'fixture',db_id:9,visible:1,server_visible:serverVisible}]:sql.includes('FROM sys.database_principals p')?[{principal_name:'dbo'},{principal_name:'guest'},{principal_name:'sys'},{principal_name:'INFORMATION_SCHEMA'},{principal_name:'run'},{principal_name:'other'}]:sql.includes('FROM sys.server_principals p')?[{login_name:'run'},{login_name:'other'}]:[{schema_name:'dbo',table_name:table,has_scope:hasScope,root_filter:rootFilter}];
 const runtime=async(sql,args=[])=>{
  if(sql.includes('USER_NAME() AS principal_name'))return [{server_name:server,db_name:'fixture',db_id:9,principal_name:runtimeName,login_name:'run'}];
  if(sql.includes('IS_SRVROLEMEMBER')){const result={};for(const match of sql.matchAll(/ AS (\w+)/g))result[match[1]]=0;result.db_owner=owner;result.flag_rollback_execute=flagExecute;result.flag_checkpoint_execute=checkpointExecute;result.flag_cutover_execute=cutoverExecute;return [result]}
  if(sql.includes('AS can_impersonate_login'))return args.map(login_name=>({login_name,can_impersonate_login:loginImpersonate}));
  if(sql.includes('AS can_impersonate'))return args.map(principal_name=>({principal_name,can_impersonate:impersonate}));
  return args.map(object_name=>({object_name,can_delete:canDelete,can_alter:0,can_control:0,can_select:canSelect,can_insert:canInsert,can_update:canUpdate}));
 };
 return {admin,runtime};
}
test('actual runtime checks reject broad, unknown, missing or mismatched permissions',async()=>{
 for(const [options,ok] of [[{},true],[{owner:1},false],[{impersonate:1},false],[{impersonate:null},false],[{loginImpersonate:1},false],[{loginImpersonate:null},false],[{serverVisible:0},false],[{serverVisible:null},false],[{flagExecute:1},false],[{flagExecute:null},false],[{checkpointExecute:1},false],[{checkpointExecute:null},false],[{cutoverExecute:1},false],[{cutoverExecute:null},false],[{canDelete:1},false],[{canDelete:null},false],[{hasScope:0,canSelect:1},false],[{hasScope:0,canSelect:0},true],[{runtimeName:'other'},false],[{server:'other'},false]]){
  const {admin,runtime}=queries(options);assert.equal((await inspectMssqlEffectivePermissions(admin,runtime,'run')).ok,ok);
 }
 assert.equal((await inspectMssqlEffectivePermissions(null,null,'run')).ok,false);
});
test('impersonation audit rejects incomplete principal inventories',async()=>{
 const {admin,runtime}=queries();
 for(const [needle,rows] of [
  ['FROM sys.database_principals p',[]],
  ['FROM sys.database_principals p',[{principal_name:'run'},{principal_name:'other'}]],
  ['FROM sys.server_principals p',[]],
  ['FROM sys.server_principals p',[{login_name:'other'}]],
 ]){
  const incomplete=async(sql,args)=>sql.includes(needle)?rows:admin(sql,args);
  assert.equal((await inspectMssqlEffectivePermissions(incomplete,runtime,'run')).ok,false);
 }
});
test('impersonation audit batches database and server principals below SQL Server parameter limits',async()=>{
 const {admin,runtime}=queries(),calls=[];
 const users=[{principal_name:'dbo'},{principal_name:'guest'},{principal_name:'sys'},{principal_name:'INFORMATION_SCHEMA'},{principal_name:'run'},
  ...Array.from({length:401},(_,i)=>({principal_name:`user_${i}`}))];
 const logins=[{login_name:'run'},...Array.from({length:401},(_,i)=>({login_name:`login_${i}`}))];
 const many=async(sql,args)=>sql.includes('FROM sys.database_principals p')?users:sql.includes('FROM sys.server_principals p')?logins:admin(sql,args);
 const checked=async(sql,args=[])=>{if(sql.includes('AS can_impersonate'))calls.push(args.length);return runtime(sql,args)};
 assert.equal((await inspectMssqlEffectivePermissions(many,checked,'run')).ok,true);
 assert.ok(calls.length>=6);assert.ok(calls.every(n=>n>0&&n<=200));
});
test('unscoped writes, including migration-ledger writes, are denied or unknown',async()=>{
 for(const table of ['inattend_tenants','schema_migrations'])for(const changes of [{canInsert:1},{canUpdate:1},{canInsert:null},{canUpdate:null}]){
  const {admin,runtime}=queries({table,hasScope:0,canSelect:0,...changes});
  assert.equal((await inspectMssqlEffectivePermissions(admin,runtime,'run')).ok,false);
 }
 const {admin,runtime}=queries({table:'schema_migrations',hasScope:0,canSelect:1});
 assert.equal((await inspectMssqlEffectivePermissions(admin,runtime,'run')).ok,true);
});
test('company root SELECT is accepted only with its exact active company filter',async()=>{
 for(const [rootFilter,ok] of [['([dbo].[inattend_company_scope_authorized]([id]))',true],['dbo.allow_everyone(id)',false],[null,false]]){
  const {admin,runtime}=queries({table:'companies',hasScope:0,rootFilter});
  assert.equal((await inspectMssqlEffectivePermissions(admin,runtime,'run')).ok,ok);
 }
});
test('every configured principal is inspected and closed without exposing connection strings',async()=>{
 const {admin,runtime}=queries();let closed=0;
 const raw=JSON.stringify({[a]:'private-a',[b]:'private-b'});
 const parse=()=>({user:'run'});
 const open=async()=>({query:runtime,close:async()=>{closed++}});
 const report=await inspectMssqlConfiguredPrincipals(admin,raw,open,parse);
 assert.deepEqual(report,{ok:true,checked:2,failed:0});assert.equal(closed,2);
 assert.doesNotMatch(JSON.stringify(report),/private/);
 let attempts=0;
 const partial=await inspectMssqlConfiguredPrincipals(admin,raw,async()=>{if(++attempts===2)throw Error('private-b');return open()},parse);
 assert.deepEqual(partial,{ok:false,checked:2,failed:1});
});
test('company connections require distinct identities, matching targets and verified TLS settings',()=>{
 const url=user=>`Server=localhost,1433;Database=fixture;User Id=${user};Password=synthetic;Encrypt=true;TrustServerCertificate=false`;
 const parseMssql=mssql.ConnectionPool.parseConnectionString.bind(mssql.ConnectionPool);
 const config={rawConfig:JSON.stringify({[a]:url('company')}),baseUrl:url('base'),bootstrapUrl:url('boot'),parseMssql};
 assert.equal(validateMssqlCompanyConnections(config).ok,true);
 assert.equal(validateMssqlCompanyConnections({...config,bootstrapUrl:url('base')}).ok,false);
 assert.equal(validateMssqlCompanyConnections({...config,bootstrapUrl:url('boot').replace('false','true')}).ok,false);
 assert.equal(validateMssqlCompanyConnections({...config,rawConfig:JSON.stringify({[a]:url('company').replace('fixture','other')})}).ok,false);
 for(const port of ['0','-1','65536','foo']){
  const bad=user=>url(user).replace('localhost,1433',`localhost,${port}`);
  assert.equal(validateMssqlCompanyConnections({...config,rawConfig:JSON.stringify({[a]:bad('company')}),baseUrl:bad('base'),bootstrapUrl:bad('boot')}).ok,false,`invalid port ${port}`);
 }
});
test('company inventory compares exact IDs, rejects duplicates and never returns connection strings',async()=>{
 assert.equal(assessCompanyInventory([a,b],[b,a],{verified:true}).ok,true);
 assert.equal(assessCompanyInventory([a],[a,b],{verified:true}).missing,1);
 assert.equal(assessCompanyInventory([a,a],[a],{verified:true}).ok,false);
 assert.equal(assessCompanyInventory([a],[a],{verified:false}).ok,false);
 const q=async sql=>sql.includes('active_filters')?[{visible:1,can_select:1,active_filters:0}]:[{id:a}];
 const report=await inspectMssqlCompanyInventory(q,JSON.stringify({[a]:'private-test-value'}));
 assert.equal(report.ok,true);assert.doesNotMatch(JSON.stringify(report),/private-test-value/);
 assert.equal((await inspectMssqlCompanyInventory(async()=>[{visible:1,can_select:1,active_filters:null}],JSON.stringify({[a]:'x'}))).ok,false);
});
test('duplicate company config keys cannot produce a passing inventory or permission report',async()=>{
 const raw=`{"${a}":"private-first","${a.toUpperCase()}":"private-second"}`;
 assert.equal((await inspectMssqlCompanyInventory(async()=>assert.fail('must fail before SQL'),raw)).ok,false);
 assert.equal((await inspectMssqlConfiguredPrincipals(async()=>[],raw,async()=>assert.fail('must not connect'),()=>({}))).ok,false);
});
