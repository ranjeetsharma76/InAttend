import {readFileSync} from 'node:fs';

export const setupStateCheckMigration={version:79,name:'setup_state_check',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported setup-state migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0079_setup_state_check.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
