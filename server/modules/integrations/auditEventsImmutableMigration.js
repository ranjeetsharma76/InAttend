import {readFileSync} from 'node:fs';

export const auditEventsImmutableMigration={version:125,name:'audit_events_append_only',statements:[],async run(q,provider){
 if(provider==='sqlite'){
  await q("CREATE TRIGGER inattend_audit_events_no_update BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT,'Audit events are append-only.'); END");
  await q("CREATE TRIGGER inattend_audit_events_no_delete BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT,'Audit events are append-only.'); END");
  return;
 }
 if(provider==='mysql'){
  await q("CREATE TRIGGER inattend_audit_events_no_update BEFORE UPDATE ON audit_events FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Audit events are append-only.'");
  await q("CREATE TRIGGER inattend_audit_events_no_delete BEFORE DELETE ON audit_events FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Audit events are append-only.'");
  return;
 }
 if(!['mssql','postgres'].includes(provider))throw new Error('Unsupported audit migration provider.');
 const sql=readFileSync(new URL(`../../../migrations/${provider}/0125_audit_events_append_only.sql`,import.meta.url),'utf8');
 for(const batch of sql.split(/^\s*GO\s*$/im).map(x=>x.trim()).filter(Boolean))await q(batch);
}};
