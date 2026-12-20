import {readFileSync} from 'node:fs';

export const flagCheckpointMigration={version:78,name:'flag_cutover_checkpoint',statements:[],async run(q,provider){
 if(provider==='mysql')return;
 if(provider==='sqlite'){
  await q('CREATE TABLE module_flag_cutover_checkpoints (id VARCHAR(64) NOT NULL PRIMARY KEY,actor_id VARCHAR(64) NOT NULL,reason TEXT NOT NULL,legacy_json TEXT NOT NULL,staged_json TEXT NOT NULL,membership_json TEXT NOT NULL,created_at VARCHAR(40) NOT NULL)');
  await q('CREATE TABLE module_flag_cutover_events (id VARCHAR(64) NOT NULL PRIMARY KEY,checkpoint_id VARCHAR(64) NOT NULL REFERENCES module_flag_cutover_checkpoints(id),event_type VARCHAR(24) NOT NULL,actor_id VARCHAR(64) NOT NULL,reason TEXT NOT NULL,details_json TEXT NOT NULL,created_at VARCHAR(40) NOT NULL,UNIQUE(checkpoint_id,event_type))');
  for(const table of ['module_flag_cutover_checkpoints','module_flag_cutover_events'])for(const action of ['UPDATE','DELETE'])
   await q(`CREATE TRIGGER ${table}_${action.toLowerCase()}_guard BEFORE ${action} ON ${table} BEGIN SELECT RAISE(ABORT,'Flag cutover records are immutable'); END`);
  return;
 }
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported flag checkpoint provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0078_flag_cutover_checkpoint.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
