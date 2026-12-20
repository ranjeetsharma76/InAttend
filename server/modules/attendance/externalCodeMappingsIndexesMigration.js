import {readFileSync} from 'node:fs';

export const externalCodeMappingsIndexesMigration={version:82,name:'external_code_mappings_indexes',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported external_code_mappings migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0082_external_code_mappings_indexes.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
