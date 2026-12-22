import {readFileSync} from 'node:fs';
export const singleIdentityTenantMigration={version:136,name:'single_identity_tenant_lookup',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0136_single_identity_tenant_lookup.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
