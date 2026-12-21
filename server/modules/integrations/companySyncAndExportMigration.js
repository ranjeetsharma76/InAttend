import {readFileSync} from 'node:fs';
export const companySyncAndExportMigration={version:135,name:'company_sync_and_export_reads',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0135_company_sync_and_export_reads.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
