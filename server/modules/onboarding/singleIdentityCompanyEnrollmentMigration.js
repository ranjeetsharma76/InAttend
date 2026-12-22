import {readFileSync} from 'node:fs';
export const singleIdentityCompanyEnrollmentMigration={version:137,name:'single_identity_company_enrollment',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0137_single_identity_company_enrollment.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
