import {readFileSync} from 'node:fs';
export const companyUnmappedCandidatesMigration={version:129,name:'company_unmapped_candidates',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0129_company_unmapped_candidates.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
