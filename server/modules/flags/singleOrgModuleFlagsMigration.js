import {readFileSync} from 'node:fs';

export const singleOrgModuleFlagsMigration={version:115,name:'single_org_module_flags',statements:[],async run(q,provider){
 if(provider==='sqlite'||provider==='mysql')return;
 if(!['mssql','postgres'].includes(provider))throw new Error('Unsupported single-organization module flag migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0115_single_org_module_flags.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
