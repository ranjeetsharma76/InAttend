import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  listCompanyConnections,
  getCompanyConnection,
  writeCompanyConnection,
} from '../server/modules/integrations/companyIntegrationConnectionsService.js';
import {
  listOpenDlqCandidates,
  dismissCompanyDlqItem,
  recordCompanySealedExport,
} from '../server/modules/integrations/companyDlqAndExportOpsService.js';
import {sanitizeConnectionRow} from '../server/modules/integrations/connectionsRoutes.js';

const user={id:'u-1',tenant_id:'t-1',company_id:'c-1'};

test('connection and DLQ/export services fail closed on older MSSQL schema versions',async()=>{
  const oldConnDb={provider:'mssql',schemaVersion:132,scopedTransaction:async()=>{throw Error('should not run')}};
  await assert.rejects(()=>listCompanyConnections({db:oldConnDb,user}),{status:409,code:'INTEGRATION_SCOPE_UNAVAILABLE'});
  await assert.rejects(()=>getCompanyConnection({db:oldConnDb,user,id:'conn-1'}),{status:409,code:'INTEGRATION_SCOPE_UNAVAILABLE'});
  await assert.rejects(()=>writeCompanyConnection({db:oldConnDb,user,sessionTokenHash:'h',id:'conn-1',fields:{}}),{status:409,code:'INTEGRATION_SCOPE_UNAVAILABLE'});

  const oldOpsDb={provider:'mssql',schemaVersion:133,scopedTransaction:async()=>{throw Error('should not run')}};
  await assert.rejects(()=>listOpenDlqCandidates({db:oldOpsDb,user}),{status:409,code:'INTEGRATION_SCOPE_UNAVAILABLE'});
  await assert.rejects(()=>dismissCompanyDlqItem({db:oldOpsDb,user,sessionTokenHash:'h',id:'dlq-1',reason:'dup'}),{status:409,code:'INTEGRATION_SCOPE_UNAVAILABLE'});
  await assert.rejects(()=>recordCompanySealedExport({db:oldOpsDb,user,sessionTokenHash:'h',exportId:'e-1',pkg:{},deliveredTransport:'MANUAL_DOWNLOAD',deliveryStatus:'READY'}),{status:409,code:'INTEGRATION_SCOPE_UNAVAILABLE'});
});

test('connection list validates tenant/company scope and strips secret flags cleanly',async()=>{
  const badDb={
    provider:'mssql',schemaVersion:133,
    scopedTransaction:async(_u,fn)=>fn(async()=>[{id:'x',tenant_id:'other',company_id:'c-1'}]),
  };
  await assert.rejects(()=>listCompanyConnections({db:badDb,user}),/Invalid scoped connection list/);

  const goodDb={
    provider:'mssql',schemaVersion:133,
    scopedTransaction:async(_u,fn)=>fn(async()=>[
      {id:'a',tenant_id:'t-1',company_id:'c-1',has_secret:1,has_pgp_public_key:0,is_enabled:1,row_version:2},
      {id:'b',tenant_id:'t-1',company_id:null,has_secret:0,has_pgp_public_key:1,is_enabled:1,row_version:1},
    ]),
  };
  const rows=await listCompanyConnections({db:goodDb,user});
  assert.equal(rows.length,2);
  assert.equal(sanitizeConnectionRow(rows[0]).hasSecret,true);
  assert.equal(sanitizeConnectionRow(rows[0]).hasPgpPublicKey,false);
  assert.equal(sanitizeConnectionRow(rows[1]).hasSecret,false);
  assert.equal(sanitizeConnectionRow(rows[1]).hasPgpPublicKey,true);
});

test('write wrappers reject missing sessionTokenHash before touching the DB',async()=>{
  const db={provider:'mssql',schemaVersion:134,scopedTransaction:async()=>{throw Error('should not run')}};
  await assert.rejects(()=>writeCompanyConnection({db,user,sessionTokenHash:'',id:'conn-1',fields:{}}),{status:409});
  await assert.rejects(()=>dismissCompanyDlqItem({db,user,sessionTokenHash:null,id:'d-1',reason:'bad row'}),{status:409});
  await assert.rejects(()=>recordCompanySealedExport({db,user,sessionTokenHash:'',exportId:'e-1',pkg:{},deliveredTransport:'MANUAL_DOWNLOAD',deliveryStatus:'READY'}),{status:409});
});

test('migrations 0133, 0134, and 0135 enforce signer hygiene, no RLS, and no runtime grants',()=>{
  for(const file of ['0133_company_integration_connections.sql','0134_company_dlq_and_export_ops.sql','0135_company_sync_and_export_reads.sql']){
    const sql=readFileSync(new URL(`../migrations/mssql/${file}`,import.meta.url),'utf8');
    assert.match(sql,/THROW 51000,/);
    assert.match(sql,/REVOKE CONNECT FROM /);
    assert.match(sql,/REVOKE EXECUTE ON OBJECT::.+ FROM public;/);
    assert.match(sql,/REMOVE PRIVATE KEY;/);
    if(file!=='0135_company_sync_and_export_reads.sql'){
      assert.match(sql,/sys\.sql_logins/);
      assert.match(sql,/dbo\.sessions/);
      assert.match(sql,/inattend_org_admin_principals/);
    }
    assert.doesNotMatch(sql,/CREATE SECURITY POLICY/i);
    assert.doesNotMatch(sql,/GRANT EXECUTE ON OBJECT::.+ TO (inattend_local|public)/i);
  }
});
