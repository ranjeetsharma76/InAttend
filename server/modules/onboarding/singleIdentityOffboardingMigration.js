import {readFileSync} from 'node:fs';
export const singleIdentityOffboardingMigration={version:139,name:'single_identity_offboarding',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0139_single_identity_offboarding.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
