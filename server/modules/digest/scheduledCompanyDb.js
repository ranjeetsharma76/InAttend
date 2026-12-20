// Use only with company IDs discovered from persisted scheduler configuration.
// Each query gets its own short scoped transaction; external delivery happens
// outside those transactions. Discovery itself still needs a system identity.
export function scheduledCompanyDb(db, companyId) {
  const identity={company_id:companyId,companies:[companyId]};
  let tenantPromise;
  const tenantId=()=>{
    if(!db.trustedTenantRouting)return Promise.resolve(companyId);
    if(!tenantPromise)tenantPromise=db.resolveTrustedCompanyTenant(identity);
    return tenantPromise;
  };
  const scopedIdentity=async()=>db.trustedTenantRouting?{...identity,tenant_id:await tenantId()}:identity;
  return {
    ...db,
    trustedTenantId:tenantId,
    assertStoredTenant:async value=>{if(db.trustedTenantRouting&&String(value||'').toLowerCase()!==(await tenantId()).toLowerCase())throw new Error('Scheduled configuration tenant does not match the trusted company tenant.')},
    query:async(sql,args=[])=>db.scopedTransaction(await scopedIdentity(),q=>q(sql,args)),
    transaction:async fn=>db.scopedTransaction(await scopedIdentity(),fn)
  };
}
