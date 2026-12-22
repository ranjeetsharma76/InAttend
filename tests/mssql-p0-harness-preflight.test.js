import test from 'node:test';
import assert from 'node:assert/strict';
import {newFixtureNames,assertFixtureNames,assertFileProbe,assertP0Preflight,assertFixtureIdentity,assertFixtureTeardown,workloadStopReasons,countUnresolvedModelPermissions} from '../scripts/lib/mssql-p0-harness.mjs';

const probe=(candidatePath='C:\\fixture.mdf')=>({knownExists:true,absentExists:false,parentExists:true,knownPath:'C:\\model.mdf',candidatePath,parentPath:'C:\\'});
const facts=()=>({server:'local-test',service:'MSSQLSERVER',database:'master',majorVersion:16,metadataVisible:true,canCreateDatabase:true,canManageLogins:true,sqlAuthenticationEnabled:true,customModelObjects:0,customModelPrincipals:0,customModelSchemas:0,unresolvedModelPermissions:0,databaseNameCollisions:0,loginNameCollisions:0,backupRestoreRequests:0,otherActiveUserRequests:0,otherUserSessions:1,freeBytes:1000,dataFileProbe:probe(),logFileProbe:probe()});
const options={expectedServer:'local-test',minFreeBytes:500};

test('model permission classification requires visible named system object grants',()=>{
 const system={class:1,majorId:-667,minorId:0,objectName:'sysquery_store_query_hints_2019',granteePrincipalId:0,permissionName:'SELECT',state:'G'};
 const visible={metadataVisible:true,expectedCount:1};
 assert.equal(countUnresolvedModelPermissions([system],visible),0);
 for(const [field,value] of [['majorId',667],['objectName',null],['minorId',1],['granteePrincipalId',5],['permissionName','EXECUTE'],['state','W'],['class',3]])assert.equal(countUnresolvedModelPermissions([{...system,[field]:value}],visible),1,field);
 assert.throws(()=>countUnresolvedModelPermissions([{...system,majorId:null}],visible));
 assert.throws(()=>countUnresolvedModelPermissions([system],{metadataVisible:false,expectedCount:1}));
 assert.throws(()=>countUnresolvedModelPermissions([system],{metadataVisible:true}));
 assert.throws(()=>countUnresolvedModelPermissions([system],{metadataVisible:true,expectedCount:2}));
 assert.throws(()=>countUnresolvedModelPermissions([system,system],{metadataVisible:true,expectedCount:2}));
 assert.throws(()=>countUnresolvedModelPermissions(null,visible));
});

test('P0 fixture names are distinct and bound to one random suffix',()=>{
 const names=newFixtureNames();assert.equal(assertFixtureNames(names),true);
 assert.throws(()=>assertFixtureNames({...names,runtime:'other'}));
 assert.throws(()=>assertFixtureNames({...names,database:'inattend_p0_'+('a'.repeat(24))}));
 assert.notEqual(newFixtureNames().database,names.database);
});

test('P0 preflight rejects uncertain identity, activity, collisions and capacity',()=>{
 assert.equal(assertP0Preflight(facts(),options),true);
 for(const [field,value] of [['server','other'],['database','other'],['majorVersion',15],['metadataVisible',false],['customModelObjects',1],['unresolvedModelPermissions',1],['unresolvedModelPermissions',undefined],['databaseNameCollisions',1],['loginNameCollisions',1],['backupRestoreRequests',1],['otherActiveUserRequests',1],['otherUserSessions',2],['otherUserSessions',null],['freeBytes',499]]){
  assert.throws(()=>assertP0Preflight({...facts(),[field]:value},options),field);
 }
});

test('workload guard reports every aggregate stop reason and rejects ambiguous counts',()=>{
 assert.deepEqual(workloadStopReasons({otherUserSessions:1,otherActiveUserRequests:0,backupRestoreRequests:0}),[]);
 assert.deepEqual(workloadStopReasons({otherUserSessions:3,otherActiveUserRequests:1,backupRestoreRequests:1}),['other_user_sessions','other_active_user_requests','backup_or_restore']);
 assert.deepEqual(workloadStopReasons({otherUserSessions:3,otherNonMasterSessions:0,otherActiveUserRequests:0,backupRestoreRequests:0},{allowIdleMasterSessions:true}),[]);
 assert.deepEqual(workloadStopReasons({otherUserSessions:3,otherNonMasterSessions:1,otherActiveUserRequests:0,backupRestoreRequests:0},{allowIdleMasterSessions:true}),['other_user_sessions']);
 assert.deepEqual(workloadStopReasons({otherUserSessions:3,otherNonMasterSessions:0,otherActiveUserRequests:1,backupRestoreRequests:0},{allowIdleMasterSessions:true}),['other_active_user_requests']);
 assert.throws(()=>workloadStopReasons({otherUserSessions:3,otherActiveUserRequests:0,backupRestoreRequests:0},{allowIdleMasterSessions:true}));
 assert.throws(()=>workloadStopReasons({otherUserSessions:3,otherActiveUserRequests:null,backupRestoreRequests:0}));
});

test('file absence cannot pass without known-file and parent visibility',()=>{
 assert.equal(assertFileProbe(probe()),true);
 for(const value of [{...probe(),knownExists:false},{...probe(),absentExists:true},{...probe(),parentExists:false},{...probe(),knownPath:'C:\\other\\known.mdf'},{...probe(),candidatePath:'C:\\..\\fixture.mdf'},{...probe(),candidatePath:'C:\\model.mdf'},{...probe(),parentPath:'D:\\'},{}])assert.throws(()=>assertFileProbe(value));
});

test('fixture ownership requires the original server, ID, creation time, marker, files and login SIDs',()=>{
 const names=newFixtureNames();
 const expected={names,server:'local-test',databaseId:12,createdAt:'2026-12-19T12:00:00',marker:'a'.repeat(48),files:['C:\\fixture.mdf','C:\\fixture.ldf'],loginSids:{migration:'0x01',bootstrap:'0x02',runtime:'0x03'}};
 const observed={server:expected.server,database:names.database,databaseId:expected.databaseId,createdAt:expected.createdAt,marker:expected.marker,files:[...expected.files],loginSids:{...expected.loginSids},metadataVisible:true};
 assert.equal(assertFixtureIdentity(expected,observed),true);
 for(const [field,value] of [['server','other'],['database','other'],['databaseId',13],['createdAt','other'],['marker','b'.repeat(48)],['metadataVisible',false],['files',['C:\\other.mdf','C:\\fixture.ldf']],['loginSids',{...observed.loginSids,runtime:'0x04'}]])assert.throws(()=>assertFixtureIdentity(expected,{...observed,[field]:value}),field);
 const duplicate={...expected.loginSids,runtime:expected.loginSids.bootstrap};
 assert.throws(()=>assertFixtureIdentity({...expected,loginSids:duplicate},{...observed,loginSids:duplicate}));
});

test('teardown cannot report zero leftovers with ambiguous files or incomplete metadata',()=>{
 const names=newFixtureNames(),expected={names,server:'local-test',databaseId:12,createdAt:'2026-12-19T12:00:00',marker:'a'.repeat(48),files:['C:\\fixture.mdf','C:\\fixture.ldf'],loginSids:{migration:'0x01',bootstrap:'0x02',runtime:'0x03'}};
 const ownershipEvidence={server:expected.server,database:names.database,databaseId:expected.databaseId,createdAt:expected.createdAt,marker:expected.marker,files:[...expected.files],loginSids:{...expected.loginSids},metadataVisible:true};
 const report={names,server:'local-test',database:names.database,ownershipEvidence,files:[...expected.files],metadataVisible:true,databases:0,logins:0,users:0,registeredFiles:0,dataFileProbe:probe(expected.files[0]),logFileProbe:probe(expected.files[1])};
 assert.equal(assertFixtureTeardown(expected,report),'0 leftovers');
 for(const [field,value] of [['server','other'],['database','other'],['ownershipEvidence',null],['ownershipEvidence',{...ownershipEvidence,databaseId:13}],['ownershipEvidence',{...ownershipEvidence,marker:'b'.repeat(48)}],['ownershipEvidence',{...ownershipEvidence,loginSids:{...ownershipEvidence.loginSids,runtime:'0x04'}}],['files',['C:\\other.mdf','C:\\fixture.ldf']],['names',{...names,runtime:'other'}],['metadataVisible',false],['databases',1],['logins',1],['users',1],['registeredFiles',1],['dataFileProbe',{...probe(expected.files[0]),knownExists:false}],['logFileProbe',{...probe(expected.files[1]),absentExists:true}],['dataFileProbe',probe('C:\\other.mdf')]])assert.throws(()=>assertFixtureTeardown(expected,{...report,[field]:value}),field);
});
