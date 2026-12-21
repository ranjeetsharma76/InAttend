import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {loadCompanyIntegrationHistory} from '../server/modules/integrations/companyIntegrationHistoryService.js';
import {readCompanyDlq} from '../server/modules/integrations/companyDlqReadService.js';

test('SQL history requires verified company scope and rejects foreign rows',async()=>{
 const user={tenant_id:randomUUID(),company_id:randomUUID()};let foreign=false,calls=0;
 const db={provider:'mssql',schemaVersion:131,scopedTransaction:async(_u,fn)=>fn(async sql=>{calls++;assert.match(sql,/inattend_company_(sync|export)_history/);return [{id:randomUUID(),company_id:foreign?randomUUID():user.company_id}]})};
 const result=await loadCompanyIntegrationHistory({db,user});assert.equal(result.inbound.length,1);assert.equal(result.outbound.length,1);assert.equal('company_id' in result.inbound[0],false);
 foreign=true;await assert.rejects(loadCompanyIntegrationHistory({db,user}),/invalid scoped integration history/i);
 db.schemaVersion=130;await assert.rejects(loadCompanyIntegrationHistory({db,user}),e=>e.code==='INTEGRATION_SCOPE_UNAVAILABLE');assert.equal(calls,4);
});

test('SQL quarantine reads refuse old schemas and rows from other companies',async()=>{
 const user={tenant_id:randomUUID(),company_id:randomUUID()};let foreign=false;
 const db={provider:'mssql',schemaVersion:132,scopedTransaction:async(_u,fn)=>fn(async(sql,args)=>{assert.match(sql,/inattend_company_dlq_(list|export)/);assert.equal(args[1],user.company_id);return [{company_id:foreign?randomUUID():user.company_id,id:randomUUID()}]})};
 assert.equal((await readCompanyDlq({db,user})).length,1);
 foreign=true;await assert.rejects(readCompanyDlq({db,user,exportRows:true}),/invalid scoped quarantine/i);
 db.schemaVersion=131;await assert.rejects(readCompanyDlq({db,user}),e=>e.code==='INTEGRATION_SCOPE_UNAVAILABLE');
});
