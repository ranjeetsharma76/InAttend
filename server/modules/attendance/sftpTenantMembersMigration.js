import {readFileSync} from 'node:fs';

export const sftpTenantMembersMigration={version:76,name:'sftp_tenant_members',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported SFTP tenant membership provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0076_sftp_tenant_members.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
