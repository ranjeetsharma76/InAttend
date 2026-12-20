import {readFileSync} from 'node:fs';

export const signedRlsSafeZdelMigration={version:92,name:'signed_rls_safe_zdel_procs',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql'||provider==='postgres')return;
 if(provider!=='mssql')throw new Error('Unsupported signed-rls-safe-zdel migration provider.');
 const sql=readFileSync(new URL('../../../migrations/mssql/0092_signed_rls_safe_zdel_procs.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
