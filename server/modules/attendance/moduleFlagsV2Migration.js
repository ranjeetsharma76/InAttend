import {readFileSync} from 'node:fs';

export const moduleFlagsV2Migration={version:77,name:'module_flags_v2',statements:[],async run(q,provider){
 if(provider==='mysql')return;
 if(provider==='sqlite'){
  await q('CREATE UNIQUE INDEX uq_company_tenant_membership ON inattend_company_tenants(company_id,tenant_id)');
  await q(`CREATE TABLE tenant_module_flags_v2 (
   id VARCHAR(128) NOT NULL PRIMARY KEY,tenant_id VARCHAR(64) NOT NULL REFERENCES inattend_tenants(id),
   company_id VARCHAR(64),module_key VARCHAR(64) NOT NULL,is_entitled INTEGER NOT NULL DEFAULT 1,is_enabled INTEGER NOT NULL DEFAULT 1,
   mode_code VARCHAR(32),effective_from VARCHAR(10),disabled_reason TEXT,row_version INTEGER NOT NULL DEFAULT 1,
   updated_by VARCHAR(64),updated_at VARCHAR(40) NOT NULL,
   FOREIGN KEY(company_id,tenant_id) REFERENCES inattend_company_tenants(company_id,tenant_id))`);
  await q('CREATE UNIQUE INDEX uq_tmf_v2_default ON tenant_module_flags_v2(tenant_id,module_key) WHERE company_id IS NULL');
  await q('CREATE UNIQUE INDEX uq_tmf_v2_company ON tenant_module_flags_v2(tenant_id,company_id,module_key) WHERE company_id IS NOT NULL');
  await q('CREATE INDEX idx_tmf_v2_lookup ON tenant_module_flags_v2(tenant_id,company_id,is_enabled)');
  return;
 }
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported module flag staging provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0077_module_flags_v2.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
