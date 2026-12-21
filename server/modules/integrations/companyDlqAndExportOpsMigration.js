import {readFileSync} from 'node:fs';
export const companyDlqAndExportOpsMigration={version:134,name:'company_dlq_and_export_ops',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0134_company_dlq_and_export_ops.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
