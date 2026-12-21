import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {configureOrgArchiveStartup} from '../server/modules/integrations/orgArchiveStartup.js';

test('organization startup pins target and excludes company and audit identities',async()=>{
 const companyId=randomUUID(),organizationId=randomUUID(),userId=randomUUID();
 const connection={server:'host',database:'db',user:'person',options:{encrypt:true,trustServerCertificate:false},secretRef:'person-1'};
 const configuration={organizationId,entries:[{companyId,serverName:'SQL',database:'db',databaseId:7,runtime:{server:'host',user:'runtime'},bootstrap:{user:'bootstrap'}}]};
 const entry={userId,companyId,tenantId:organizationId,serverName:'SQL',database:'db',databaseId:7,sid:'ab',connection};
 const driver={ConnectionPool:class{},Request:class{},Transaction:class{}};let reads=0;
 const invoke=(x,db={})=>configureOrgArchiveStartup({db,configuration,audit:{user:'audit'},archive:{directory:'protected',entries:[x]},driver,storeFactory:()=>({get:async()=>{reads++;return 'secret'}})});
 for(const change of [{databaseId:8},{companyId:randomUUID()},{connection:{...connection,user:'runtime'}},{connection:{...connection,server:'other'}}])await assert.rejects(invoke({...entry,...change}),/configuration/i);
 assert.equal(reads,0);
 const db=await invoke(entry);assert.equal(typeof db.orgArchiveIdentity,'function');assert.equal(typeof db.personMappingIdentity,'function');assert.equal(reads,1);
});
