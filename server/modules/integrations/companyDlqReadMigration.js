import {readFileSync} from 'node:fs';
export const companyDlqReadMigration={version:132,name:'company_dlq_reads',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0132_company_dlq_reads.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
