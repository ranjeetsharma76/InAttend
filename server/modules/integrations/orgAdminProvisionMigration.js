import {readFileSync} from 'node:fs';
export const orgAdminProvisionMigration={version:122,name:'org_admin_provisioning',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0122_org_admin_provisioning.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
