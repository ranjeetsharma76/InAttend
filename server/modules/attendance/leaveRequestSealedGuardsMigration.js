import {readFileSync} from 'node:fs';

export const leaveRequestSealedGuardsMigration={version:112,name:'leave_request_sealed_guards',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['mssql','postgres'].includes(provider))throw new Error('Unsupported leave request guard migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0112_leave_request_sealed_guards.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
