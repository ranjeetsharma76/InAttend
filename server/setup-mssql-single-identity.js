import {readFileSync} from 'node:fs';

const manifest=JSON.parse(readFileSync(new URL('./setup-mssql-grant-manifest.json',import.meta.url),'utf8'));
const allowed=/^(?:SELECT|INSERT|UPDATE|EXECUTE|VIEW DEFINITION):dbo\.[A-Za-z_][A-Za-z0-9_]*$/;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Staged grant plan for a single shared application login. This does not create
// a login or modify a database. Review effective permissions before deployment.
export function buildSingleIdentityGrantPlan(source=manifest){
 if(!source||typeof source!=='object'||!['boot','runtime','company'].every(key=>Array.isArray(source[key])))throw new Error('Invalid SQL grant manifest.');
 const combined=[...Object.values(source).flat(),'EXECUTE:dbo.inattend_single_identity_tenant_lookup','EXECUTE:dbo.inattend_single_identity_enroll_company','EXECUTE:dbo.inattend_single_identity_revoke_role','INSERT:dbo.integration_archive_events']
  .filter(entry=>!['INSERT:dbo.schema_migrations','UPDATE:dbo.schema_migrations','UPDATE:dbo.sealed_export_runs','EXECUTE:dbo.inattend_company_mapping_write'].includes(entry));
 if(combined.some(entry=>typeof entry!=='string'||!allowed.test(entry)))throw new Error('Invalid SQL grant manifest.');
 return [...new Set(combined)].sort();
}

// A reviewable plan only: setup must not alter an existing login merely because
// its generated name happens to match. Applying this is a separate operation.
export function buildSingleIdentityProvisionPlan({databaseName,companyId,tenantId}){
 if(typeof databaseName!=='string'||!/^[A-Za-z0-9_.-]{1,128}$/.test(databaseName)||typeof companyId!=='string'||!uuid.test(companyId)||typeof tenantId!=='string'||!uuid.test(tenantId))throw new Error('Invalid single-identity setup plan.');
 const prefix=databaseName.toLowerCase().replace(/[^a-z0-9_]/g,'_').slice(0,48);
 return {databaseName,applicationLogin:`${prefix}_app`,companyId:companyId.toLowerCase(),tenantId:tenantId.toLowerCase(),grants:buildSingleIdentityGrantPlan()};
}
