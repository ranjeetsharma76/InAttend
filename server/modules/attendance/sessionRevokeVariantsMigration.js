import {readFileSync} from 'node:fs';

export const sessionRevokeVariantsMigration={version:93,name:'session_revoke_variants',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported session-revoke-variants migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0093_session_revoke_variants.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
