import {readFileSync} from 'node:fs';

export const sessionRevocationProcsMigration={version:88,name:'session_revocation_procs',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported session-revocation migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0088_session_revocation_procs.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
