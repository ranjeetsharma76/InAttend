import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeCompanyMapping} from '../server/modules/integrations/companyMappingWriteService.js';
import {loadExternalCodeLookup,detectUnmappedCandidates} from '../server/modules/integrations/codeMappingsHelper.js';

const user=()=>({id:randomUUID(),tenant_id:randomUUID(),company_id:randomUUID()});
const input={externalSource:'GENERIC',category:'SITE',externalCode:'A',internalCode:'B',isActive:true};

test('SQL mapping writes require the scoped procedure and reject invalid returned scope',async()=>{
 const u=user();let calls=0,foreign=false;
 const db={provider:'mssql',schemaVersion:130,personMappingIdentity:async({user:identity,id,version})=>{assert.equal(identity,u);calls++;return [{status:'OK',id,tenant_id:u.tenant_id,company_id:foreign?randomUUID():u.company_id,row_version:version+1,updated_at:'2026-01-01T00:00:00Z'}]}};
 const row=await writeCompanyMapping({db,user:u,input});assert.equal(row.companyId,u.company_id);assert.equal(row.rowVersion,1);
 await assert.rejects(writeCompanyMapping({db,user:u,input,id:randomUUID()}),e=>e.code==='VERSION_REQUIRED');assert.equal(calls,1);
 foreign=true;await assert.rejects(writeCompanyMapping({db,user:u,input}),/invalid scoped mapping write result/i);
 db.schemaVersion=129;await assert.rejects(writeCompanyMapping({db,user:u,input}),e=>e.code==='MAPPING_SCOPE_UNAVAILABLE');
});

test('SQL lookup rejects foreign rows and does not fall back to table reads',async()=>{
 const u=user(),db={provider:'mssql',schemaVersion:129};let calls=0;
 const q=async(sql)=>{calls++;assert.match(sql,/EXEC dbo\.inattend_company_mapping_active/);return [{tenant_id:u.tenant_id,company_id:randomUUID(),is_active:1}]};
 await assert.rejects(loadExternalCodeLookup(q,u.tenant_id,u.company_id,db),/invalid scoped mapping lookup/i);
 db.schemaVersion=128;await assert.rejects(detectUnmappedCandidates(q,u.tenant_id,u.company_id,db),e=>e.code==='MAPPING_SCOPE_UNAVAILABLE');assert.equal(calls,1);
});
