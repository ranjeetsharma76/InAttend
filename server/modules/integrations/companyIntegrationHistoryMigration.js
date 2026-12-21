import {readFileSync} from 'node:fs';
export const companyIntegrationHistoryMigration={version:131,name:'company_integration_history',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0131_company_integration_history.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
