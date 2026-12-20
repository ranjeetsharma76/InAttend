import {readFileSync} from 'node:fs';

export const bootstrapCountersMigration={version:84,name:'bootstrap_counters',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported bootstrap-counters migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0084_bootstrap_counters.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
