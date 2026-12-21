import {readFileSync} from 'node:fs';

export const orgIntegrationArchiveMigration={version:119,name:'org_integration_archive',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0119_org_integration_archive.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
