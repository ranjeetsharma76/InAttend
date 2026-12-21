import {readFileSync} from 'node:fs';
export const companyMappingOperationsMigration={version:128,name:'company_mapping_operations',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0128_company_mapping_operations.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
