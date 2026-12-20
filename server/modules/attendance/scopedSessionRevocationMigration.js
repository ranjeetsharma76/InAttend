import {readFileSync} from 'node:fs';

export const scopedSessionRevocationMigration={version:96,name:'scoped_session_revocation',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0096_scoped_session_revocation.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
