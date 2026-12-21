import {readFileSync} from 'node:fs';

export const orgAdminPrincipalMigration={version:118,name:'org_admin_principal_boundary',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0118_org_admin_principal_boundary.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
