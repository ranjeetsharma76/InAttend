import {readFileSync} from 'node:fs';
export const singleIdentityManagerRevocationMigration={version:141,name:'single_identity_manager_revocation',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0141_single_identity_manager_revocation.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
