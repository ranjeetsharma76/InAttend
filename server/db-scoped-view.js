import {authorizedCompanyScope} from './db-tenant-scope.js';

// For pre-authentication discovery only: companyId must come from a persisted
// credential or session lookup, not a request-supplied company selector.
export async function discoveredCompanyIdentity(db,companyId){
 const identity={company_id:companyId,companies:[companyId]};
 authorizedCompanyScope(identity);
 if(db.trustedTenantRouting)identity.tenant_id=await db.resolveTrustedCompanyTenant(identity);
 return identity;
}

// Adapt legacy services to a verified request identity. Each query uses its own
// scoped transaction so network calls are never made while a transaction is held.
export function requestScopedDb(db,identity){
 authorizedCompanyScope(identity);
 return {
  ...db,
  query:(sql,args=[])=>db.scopedTransaction(identity,q=>q(sql,args)),
  transaction:fn=>db.scopedTransaction(identity,fn)
 };
}
