import {readFileSync} from 'node:fs';
export const personMappingWriteMigration={version:130,name:'person_mapping_write',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0130_person_mapping_write.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
