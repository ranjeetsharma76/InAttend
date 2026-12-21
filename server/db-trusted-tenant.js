// Only server-provisioned tenant IDs may be checked through the scoped DB connection.
// This is a necessary startup condition, not proof that RLS or grants are safe.
// Standalone mode remains experimental and cannot bypass the production gate.
export function assertProductionTenantRouting({ provider, trustedTenantRouting }) {
  if (provider === 'mssql' && trustedTenantRouting !== true) {
    throw new Error('SQL Server requires trusted tenant routing and separately provisioned company and bootstrap identities in every environment.');
  }
}

export async function assertTrustedTenantAccess(q,provider,tenantId){
  if(typeof tenantId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId))throw new Error('A verified tenant ID is required.');
  if(!['postgres','mssql'].includes(provider))throw new Error('Trusted tenant predicates require PostgreSQL or SQL Server.');
  const sql=provider==='postgres'?'SELECT public.inattend_tenant_scope_authorized(?) AS authorized':'SELECT permitted AS authorized FROM dbo.inattend_tenant_scope_authorized(?)';
  const rows=await q(sql,[tenantId]);
  if(rows.length!==1||![true,1].includes(rows[0]?.authorized))throw new Error('Database principal is not authorized for this tenant.');
}

export async function resolveTrustedTenant(q,provider){
  if(!['postgres','mssql'].includes(provider))throw new Error('Trusted tenant resolution requires PostgreSQL or SQL Server.');
  const sql=provider==='postgres'?'SELECT public.inattend_resolved_tenant() AS tenant_id':'SELECT tenant_id FROM dbo.inattend_resolved_tenant()';
  const rows=await q(sql,[]),tenant=rows[0]?.tenant_id;
  if(rows.length!==1||typeof tenant!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenant))throw new Error('No active trusted tenant is provisioned for this company principal.');
  return tenant;
}
