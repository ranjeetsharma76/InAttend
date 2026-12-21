import {readFileSync} from 'node:fs';
export const companyMappingFilteredReadMigration={version:127,name:'company_mapping_filtered_read',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0127_company_mapping_filtered_read.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
