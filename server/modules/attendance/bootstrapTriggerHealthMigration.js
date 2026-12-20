import {readFileSync} from 'node:fs';

export const bootstrapTriggerHealthMigration={version:85,name:'bootstrap_trigger_health',statements:[],async run(q,provider){
 if(provider!=='mssql')return;
 const sql=readFileSync(new URL('../../../migrations/mssql/0085_bootstrap_trigger_health.sql',import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
