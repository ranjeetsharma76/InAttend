import {readFileSync} from 'node:fs';

export const rbacTier5RevokeMigration={version:91,name:'rbac_and_tier5_revoke_procs',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported rbac-tier5-revoke migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0091_rbac_and_tier5_revoke_procs.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
