// The existing audit procedure executes as owner, which does not bypass SQL
// Server filter predicates. Reject filtered or unverifiable aggregate evidence.
const fields=['companies','unassigned_companies','inactive_tenant_companies','legacy_shared_flags','v2_flag_rows','shared_code_mappings','shared_integrations','shared_flag_audits'];
export function validateTenantReadinessProcRow(rows){
 if(!Array.isArray(rows)||rows.length!==1||!rows[0])throw new Error('Audit procedure returned an invalid response.');
 const row=rows[0];
 for(const key of fields){
  const value=row[key];
  if(!(typeof value==='bigint'||typeof value==='number'||(typeof value==='string'&&/^\d+$/.test(value))))throw new Error(`Audit count ${key} is missing or invalid.`);
  const count=Number(value);
  if(!Number.isSafeInteger(count)||count<0)throw new Error(`Audit count ${key} is missing or invalid.`);
 }
 if(Number(row.unassigned_companies)+Number(row.inactive_tenant_companies)>Number(row.companies))
  throw new Error('Audit company counts are inconsistent.');
 return row;
}

export async function assertMssqlAuditSourcesUnfiltered(q){
 const rows=await q(`SELECT HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'VIEW DEFINITION') AS visible,
 (SELECT COUNT(*) FROM sys.security_predicates sp JOIN sys.security_policies p ON p.object_id=sp.object_id
  WHERE p.is_enabled=1 AND sp.predicate_type_desc=N'FILTER' AND sp.target_object_id IN
  (OBJECT_ID(N'dbo.companies'),OBJECT_ID(N'dbo.inattend_company_tenants'),OBJECT_ID(N'dbo.inattend_tenants'),
   OBJECT_ID(N'dbo.tenant_module_flags'),OBJECT_ID(N'dbo.tenant_module_flags_v2'),OBJECT_ID(N'dbo.external_code_mappings'),
   OBJECT_ID(N'dbo.integration_connections'),OBJECT_ID(N'dbo.module_flag_audit'))) AS filtered_sources,
 CASE WHEN OBJECT_ID(N'dbo.companies',N'U') IS NOT NULL AND OBJECT_ID(N'dbo.tenant_module_flags',N'U') IS NOT NULL
  AND OBJECT_ID(N'dbo.external_code_mappings',N'U') IS NOT NULL AND OBJECT_ID(N'dbo.integration_connections',N'U') IS NOT NULL
  AND OBJECT_ID(N'dbo.module_flag_audit',N'U') IS NOT NULL AND OBJECT_ID(N'dbo.inattend_company_tenants',N'U') IS NOT NULL
  AND OBJECT_ID(N'dbo.inattend_tenants',N'U') IS NOT NULL AND OBJECT_ID(N'dbo.tenant_module_flags_v2',N'U') IS NOT NULL THEN 1 ELSE 0 END AS sources_present`);
 const row=rows?.[0];
 if(!Array.isArray(rows)||rows.length!==1||![1,true].includes(row?.visible)||![1,true].includes(row?.sources_present)||row?.filtered_sources!==0)
  throw new Error('Audit source visibility or unfiltered access cannot be verified.');
}

export async function readMssqlTenantReadiness(q){
 await assertMssqlAuditSourcesUnfiltered(q);
 const row=validateTenantReadinessProcRow(await q('EXEC dbo.inattend_audit_tenant_readiness'));
 await assertMssqlAuditSourcesUnfiltered(q);
 return row;
}
