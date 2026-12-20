import {readFileSync} from 'node:fs';

export const tier4CfgDeleteMigration={version:94,name:'tier4_cfg_delete_procs',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported tier4-cfg-delete migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0094_tier4_cfg_delete_procs.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
