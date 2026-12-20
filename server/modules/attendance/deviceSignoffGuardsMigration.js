import {readFileSync} from 'node:fs';

export const deviceSignoffGuardsMigration={version:75,name:'device_signoff_guards',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported device and sign-off guard provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0075_device_signoff_guards.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
