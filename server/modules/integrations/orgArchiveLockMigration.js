import {readFileSync} from 'node:fs';

export const orgArchiveLockMigration={version:120,name:'org_archive_revocation_lock',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0120_org_archive_revocation_lock.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
