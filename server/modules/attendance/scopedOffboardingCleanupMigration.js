import {readFileSync} from 'node:fs';

export const scopedOffboardingCleanupMigration={version:114,name:'scoped_offboarding_cleanup',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['mssql','postgres'].includes(provider))throw new Error('Unsupported scoped offboarding migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0114_scoped_offboarding_cleanup.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
