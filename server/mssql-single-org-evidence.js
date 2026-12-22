// Read-only Phase 1 evidence for one organization in one SQL Server database.
// Run with a separately authorized metadata-visible audit identity in one
// serializable transaction. This is not a startup bypass or deployment approval.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const required=Array.from({length:138},(_,i)=>i+1).filter(v=>v!==68);
const one=x=>x===1||x===true;

export async function inspectSingleOrganization({auditTransaction,expected}){
 if(typeof auditTransaction!=='function'||!expected||!uuid.test(expected.organizationId||'')||
   typeof expected.server!=='string'||!expected.server||typeof expected.database!=='string'||!expected.database||
   !Number.isSafeInteger(expected.databaseId)||expected.databaseId<=4)throw new Error('Invalid single-organization evidence request.');
 return auditTransaction(async q=>{
  const metadata=await q("SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION') metadata_visible,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW SECURITY DEFINITION') security_visible");
  const policies=await q('SELECT COUNT(*) AS n FROM sys.security_policies');
  const versions=await q('SELECT version FROM dbo.schema_migrations');
  const tenants=await q('SELECT id,status FROM dbo.inattend_tenants');
  const companies=await q('SELECT id FROM dbo.companies');
  const memberships=await q('SELECT company_id,tenant_id FROM dbo.inattend_company_tenants');
  const m=metadata?.[0],id=expected.organizationId.toLowerCase();
  const metadataVerified=metadata?.length===1&&typeof m.server_name==='string'&&m.server_name.toLowerCase()===expected.server.toLowerCase()&&
   typeof m.database_name==='string'&&m.database_name.toLowerCase()===expected.database.toLowerCase()&&Number(m.database_id)===expected.databaseId&&one(m.metadata_visible)&&one(m.security_visible);
  const numbers=Array.isArray(versions)?versions.map(x=>Number(x.version)):[];
  const schemaVerified=numbers.length===required.length&&new Set(numbers).size===required.length&&required.every(v=>numbers.includes(v));
  const oneOrganization=Array.isArray(tenants)&&tenants.length===1&&typeof tenants[0]?.id==='string'&&tenants[0].id.toLowerCase()===id&&tenants[0].status==='Active';
  const companyIds=Array.isArray(companies)?companies.map(x=>x.id):[];
  const validCompanies=companyIds.length>0&&companyIds.every(x=>typeof x==='string'&&uuid.test(x))&&new Set(companyIds.map(x=>x.toLowerCase())).size===companyIds.length;
  const companySet=new Set(validCompanies?companyIds.map(x=>x.toLowerCase()):[]);
  const validMemberships=validCompanies&&Array.isArray(memberships)&&memberships.length===companyIds.length&&memberships.every(x=>
   typeof x.company_id==='string'&&companySet.has(x.company_id.toLowerCase())&&typeof x.tenant_id==='string'&&x.tenant_id.toLowerCase()===id)&&
   new Set(memberships.map(x=>x.company_id.toLowerCase())).size===companyIds.length;
  return {metadataVerified,schemaVerified,rlsAbsent:policies?.length===1&&(policies[0].n===0||policies[0].n===0n),oneOrganization,validCompanies,validMemberships,companyCount:companyIds.length};
 });
}

// Explicitly closed: database evidence alone is not a security or release sign-off.
export function evaluateSingleOrganizationGate(evidence){
 const checks=['metadataVerified','schemaVerified','rlsAbsent','oneOrganization','validCompanies','validMemberships'];
 return {ok:false,checks:{organizationEvidence:checks.every(k=>evidence?.[k]===true),runtimeAndBootstrapPrivileges:false,applicationIsolation:false,recoveryAndOperations:false},
  reason:'Single-organization SQL Server production readiness has not been verified.'};
}
