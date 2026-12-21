import test from 'node:test';
import assert from 'node:assert/strict';
import {inspectSingleOrgPermissions} from '../server/mssql-single-org-permission-audit.js';
import {SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP} from '../server/mssql-single-org-legacy-cleanup.js';
import {RUN_SIGNED_ZDEL_PROCS,RUN_SIGNED_TIER4_PROCS} from '../scripts/generate-mssql-grants.mjs';
const expected={server:'SQL',database:'fixture',databaseId:9,login:'run'};
const objects=[{schema_name:'dbo',object_name:'employees',object_type:'U'},{schema_name:'dbo',object_name:'rosters',object_type:'V'},{schema_name:'dbo',object_name:'maintenance',object_type:'P'}];
const advanced=Object.fromEntries([...Array.from({length:7},(_,i)=>[`role_${i}`,0]),...Array.from({length:5},(_,i)=>[`dbrole_${i}`,0]),...Array.from({length:6},(_,i)=>[`server_${i}`,0]),...Array.from({length:4},(_,i)=>[`database_${i}`,0])]);
function fixture({permissions={},identity={},metadata={},changed=false}={}){
 let count=0;
 return {auditQuery:async sql=>sql.includes('SERVERPROPERTY')?[{server_name:'SQL',database_name:'fixture',database_id:9,metadata_visible:1,security_visible:1,...metadata}]:(++count===2&&changed?objects.slice(1):objects),
 principalQuery:async sql=>sql.includes('SERVERPROPERTY')?[{server_name:'SQL',database_name:'fixture',database_id:9,login_name:'run',user_name:'run',db_owner:0,sysadmin:0,db_control:0,schema_alter:0,create_table:0,...advanced,...identity}]:[{can_alter:0,can_control:0,can_select:0,can_insert:0,can_update:0,can_delete:0,can_execute:0,...permissions}]};
}
test('single-organization permission audit checks catalog objects and pins identity',async()=>{
 const result=await inspectSingleOrgPermissions({...fixture(),expected,kind:'runtime'});
 assert.equal(result.ok,false);assert.equal(result.objectPermissionsClean,true);assert.equal(result.objectsChecked,3);assert.equal(result.inventoryStable,true);
 for(const changes of [{metadata:{metadata_visible:null}},{identity:{login_name:'other'}},{identity:{db_owner:1}},{identity:{dbrole_0:1}},{identity:{dbrole_2:null}},{identity:{server_0:1}},{identity:{database_0:null}},{permissions:{can_delete:1}},{permissions:{can_alter:null}},{changed:true}])
  assert.equal((await inspectSingleOrgPermissions({...fixture(changes),expected,kind:'runtime'})).objectPermissionsClean,false);
});
test('runtime audit rejects unreviewed objects when approvedObjects allowlist is supplied',async()=>{
 const bad=await inspectSingleOrgPermissions({...fixture({permissions:{can_select:1}}),expected,kind:'runtime',approvedObjects:['rosters']});
 assert.equal(bad.objectPermissionsClean,false);
 assert.ok(bad.problems.some(p=>p.includes('employees')));
 const good=await inspectSingleOrgPermissions({...fixture({permissions:{can_select:1}}),expected,kind:'runtime',approvedObjects:['employees','rosters','maintenance']});
 assert.equal(good.objectPermissionsClean,true);
});
test('bootstrap audit rejects unexpected reads, writes and executable procedures',async()=>{
 for(const permissions of [{can_select:1},{can_insert:1},{can_execute:1},{can_delete:null}])
  assert.equal((await inspectSingleOrgPermissions({...fixture({permissions}),expected,kind:'bootstrap'})).objectPermissionsClean,false);
 const allowed=await inspectSingleOrgPermissions({...fixture({permissions:{can_execute:1}}),expected,kind:'bootstrap',bootstrapObjects:['maintenance']});
 assert.equal(allowed.ok,false);assert.equal(allowed.objectPermissionsClean,true);
 await assert.rejects(inspectSingleOrgPermissions({...fixture(),expected,kind:'bootstrap',bootstrapObjects:['bad];DROP']}));
});
test('single-organization review covers legacy cleanup grants suggested by the old generator',()=>{
 assert.equal(new Set(SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP).size,SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP.length);
 for(const name of [...RUN_SIGNED_ZDEL_PROCS,...RUN_SIGNED_TIER4_PROCS])assert.ok(SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP.includes(name),name);
});
