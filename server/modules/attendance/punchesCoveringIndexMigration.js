import {readFileSync} from 'node:fs';

export const punchesCoveringIndexMigration={version:95,name:'mssql_punches_covering_index',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported punches-covering-index migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0095_mssql_punches_covering_index.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
