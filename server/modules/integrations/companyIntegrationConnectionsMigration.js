import {readFileSync} from 'node:fs';
export const companyIntegrationConnectionsMigration={version:133,name:'company_integration_connections',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0133_company_integration_connections.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
