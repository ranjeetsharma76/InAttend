import {readFileSync} from 'node:fs';

export const scopedLegacyCleanupMigration={version:116,name:'scoped_legacy_cleanup_replacements',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0116_scoped_legacy_cleanup_replacements.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
