import {readFileSync} from 'node:fs';

export const tier1AuthDiscoveryMigration={version:90,name:'tier1_delete_and_remaining_discovery',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported tier1-auth-discovery migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0090_tier1_delete_and_remaining_discovery.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
