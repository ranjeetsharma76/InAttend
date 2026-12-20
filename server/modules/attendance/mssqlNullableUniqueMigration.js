import {readFileSync} from 'node:fs';

export const mssqlNullableUniqueMigration={version:81,name:'mssql_nullable_unique_indexes',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0081_mssql_nullable_unique_indexes.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
