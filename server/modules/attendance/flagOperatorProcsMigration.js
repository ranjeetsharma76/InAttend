import {readFileSync} from 'node:fs';

export const flagOperatorProcsMigration={version:86,name:'flag_operator_procs',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported flag-operator migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0086_flag_operator_procs.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
