import {readFileSync} from 'node:fs';

export const perfIndexesMigration={version:87,name:'mssql_perf_and_indexes',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported perf-indexes migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0087_mssql_perf_and_indexes.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
