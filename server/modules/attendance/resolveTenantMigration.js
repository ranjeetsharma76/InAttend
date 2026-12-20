import {readFileSync} from 'node:fs';

export const resolveTenantMigration={version:74,name:'resolve_trusted_tenant',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported trusted tenant resolver provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0074_resolve_trusted_tenant.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
