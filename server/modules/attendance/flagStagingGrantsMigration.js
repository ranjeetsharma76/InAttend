import {readFileSync} from 'node:fs';

export const flagStagingGrantsMigration={version:80,name:'flag_staging_grants',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported flag staging grants provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0080_flag_staging_grants.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
