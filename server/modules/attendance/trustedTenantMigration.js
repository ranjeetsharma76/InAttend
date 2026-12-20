import {readFileSync} from 'node:fs';

// Staged registry: membership is never inferred or automatically granted.
export const trustedTenantMigration={
  version:73,name:'trusted_tenant_membership',statements:[],
  async run(q,provider){
    if(provider==='sqlite'||provider==='mysql'){
      await q("CREATE TABLE inattend_tenants (id VARCHAR(64) PRIMARY KEY,name VARCHAR(160) NOT NULL,status VARCHAR(16) NOT NULL CHECK (status IN ('Active','Suspended')),created_at VARCHAR(40) NOT NULL)");
      await q('CREATE TABLE inattend_company_tenants (company_id VARCHAR(64) PRIMARY KEY REFERENCES companies(id),tenant_id VARCHAR(64) NOT NULL REFERENCES inattend_tenants(id),approved_by VARCHAR(128) NOT NULL,approved_at VARCHAR(40) NOT NULL)');
      return;
    }
    if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported tenant membership migration provider.');
    const sql=readFileSync(new URL(`../../../migrations/${provider}/0073_trusted_tenant_membership.sql`,import.meta.url),'utf8');
    for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
  }
};
