import {readFileSync} from 'node:fs';

export const scopedPasswordResetMigration={version:113,name:'scoped_password_reset_invalidation',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['mssql','postgres'].includes(provider))throw new Error('Unsupported scoped reset migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0113_scoped_password_reset_invalidation.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
