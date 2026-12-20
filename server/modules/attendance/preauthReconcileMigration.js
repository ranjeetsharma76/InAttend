import {readFileSync} from 'node:fs';

export const preauthReconcileMigration={version:89,name:'preauth_reconcile_and_device_revoke',statements:[],async run(q,provider){
 if(provider==='sqlite'){
  const cols=await q('PRAGMA table_info(sessions)');
  if(!cols.some(c=>c.name==='company_id'))await q('ALTER TABLE sessions ADD COLUMN company_id VARCHAR(64)');
  await q('UPDATE sessions SET company_id=(SELECT company_id FROM users WHERE users.id=sessions.user_id) WHERE company_id IS NULL');
  await q('CREATE INDEX IF NOT EXISTS idx_sessions_company_expires ON sessions(company_id,expires_at)');
  return;
 }
 if(provider==='mysql')return;
 if(!['postgres','mssql'].includes(provider))throw new Error('Unsupported preauth-reconcile migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0089_preauth_reconcile_and_device_revoke.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean))await q(batch);
}};
