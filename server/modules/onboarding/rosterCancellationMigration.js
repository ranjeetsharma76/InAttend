import {sealedTimeMatch} from '../../sealed-time.js';

// Existing history remains in shift_rosters. Operational reads use the active view.
export const rosterCancellationMigration={version:66,name:'roster_cancellation_view',statements:["CREATE VIEW active_shift_rosters AS SELECT * FROM shift_rosters WHERE status <> 'Cancelled'"],run:async(q,provider)=>{
 if(provider!=='sqlite')return;
 for(const op of ['UPDATE','DELETE'])await q(`CREATE TRIGGER cancelled_roster_no_${op.toLowerCase()} BEFORE ${op} ON shift_rosters WHEN OLD.status='Cancelled' BEGIN SELECT RAISE(ABORT, 'Cancelled rosters are immutable'); END`);
 for(const op of ['UPDATE','DELETE'])await q(`CREATE TRIGGER roster_revision_no_${op.toLowerCase()} BEFORE ${op} ON shift_roster_revisions BEGIN SELECT RAISE(ABORT, 'Roster revisions are immutable'); END`);
 for(const table of ['punches','regularization_requests'])for(const [op,ref] of [['INSERT','NEW'],['DELETE','OLD'],['UPDATE','BOTH']]){
  await q(`DROP TRIGGER IF EXISTS sealed_${table}_${op.toLowerCase()}`);
  const condition=x=>`EXISTS (SELECT 1 FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.draft_id=d.id AND p.company_id=d.company_id AND p.state='Sealed' WHERE d.company_id=${x}.company_id AND ${sealedTimeMatch(`${x}.company_id`,`${x}.employee_id`,`${x}.occurred_at`,true)})`;
  const when=ref==='BOTH'?`(${condition('OLD')}) OR (${condition('NEW')})`:condition(ref);
  await q(`CREATE TRIGGER sealed_${table}_${op.toLowerCase()} BEFORE ${op} ON ${table} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'Sealed period source is locked'); END`);
 }
}};
