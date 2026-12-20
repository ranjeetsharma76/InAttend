import {randomUUID} from 'node:crypto';
import {assertEmployeeSiteRange} from '../../site-scope.js';
import {activeKeepRevision,loadKeepRevisions,rosterFingerprint} from './rosterKeep.js';

const fail=(message,status=409)=>Object.assign(new Error(message),{status});
export async function cancelWeeklyOffConflict(q,{company,user,siteScope,rosterId,policyId,fingerprint,reason,audit}){
 await q('UPDATE companies SET name=name WHERE id=?',[company]);
 const r=(await q('SELECT * FROM shift_rosters WHERE company_id=? AND id=?',[company,rosterId]))[0];
 if(!r)throw fail('Roster not found.',404);
 await assertEmployeeSiteRange(q,company,r.employee_id,r.shift_date,r.shift_date,siteScope);
 if((await q('SELECT employee_id FROM employee_accounts WHERE company_id=? AND user_id=?',[company,user.id])).some(x=>x.employee_id===r.employee_id))throw fail('You cannot resolve your own roster conflict.',403);
 if(r.status==='Cancelled'){
  const revisions=await q('SELECT after_data,actor_id,reason FROM shift_roster_revisions WHERE company_id=? AND roster_id=? ORDER BY created_at DESC',[company,r.id]);
  for(const revision of revisions){let x;try{x=JSON.parse(revision.after_data)}catch{continue}if(x.kind==='weekly_off_cancelled'&&x.policyId===policyId&&x.rosterFingerprint===fingerprint&&revision.actor_id===user.id&&revision.reason===reason)return {rosterId:r.id,replayed:true};}
  throw fail('Roster has already been cancelled.');
 }
 if(r.status!=='Published'||Date.parse(r.capture_start)<=Date.now())throw fail('Only future published shifts with unopened capture windows can be cancelled.');
 if(rosterFingerprint(r)!==fingerprint)throw fail('Roster changed; reload before deciding.');
 if((await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id WHERE d.company_id=? AND d.period=? AND p.state IN ('Closing','Sealed')",[company,r.shift_date.slice(0,7)])).length)throw fail('The attendance period is closing or sealed.');
 const sites=await q('SELECT site_id FROM employee_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)',[company,r.employee_id,r.shift_date,r.shift_date]);
 if(sites.length!==1)throw fail('An unambiguous site assignment is required.');
 const policy=(await q('SELECT * FROM site_weekly_off_policies WHERE company_id=? AND site_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1',[company,sites[0].site_id,r.shift_date]))[0];
 if(!policy||policy.id!==policyId||!JSON.parse(policy.weekly_off_json).includes(new Date(r.shift_date+'T12:00:00Z').getUTCDay()))throw fail('The weekly-off policy changed; reload the conflict.');
 if(activeKeepRevision((await loadKeepRevisions(q,company,[r.id])).get(r.id)||[],r,policy.id))throw fail('This shift has already been retained as an exception; reload the conflict.');
 if((await q('SELECT id FROM employee_shift_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) AND weekly_off_json IS NOT NULL',[company,r.employee_id,r.shift_date,r.shift_date])).length)throw fail('An explicit shift schedule takes precedence; reload the conflict.');
 for(const table of ['attendance_reviews','attendance_outcome_confirmations','overtime_requests','payroll_confirmed_absences','comp_off_requests'])if((await q(`SELECT id FROM ${table} WHERE company_id=? AND roster_id=? LIMIT 1`,[company,r.id])).length)throw fail('This roster has attendance or payroll history and must be reviewed separately.');
 if((await q('SELECT id FROM shift_swap_requests WHERE company_id=? AND (requester_roster_id=? OR colleague_roster_id=?) LIMIT 1',[company,r.id,r.id])).length)throw fail('This roster has shift-swap history and must be reviewed separately.');
 for(const [table,dateColumn] of [['attendance_daily','attendance_date'],['overtime_approvals','work_date'],['comp_off_requests','work_date']])if((await q(`SELECT id FROM ${table} WHERE company_id=? AND employee_id=? AND ${dateColumn}=? LIMIT 1`,[company,r.employee_id,r.shift_date])).length)throw fail('Attendance or overtime history exists on this date; review it before cancelling.');
 for(const table of ['punches','device_event_log','regularization_requests'])if((await q(`SELECT id FROM ${table} WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? LIMIT 1`,[company,r.employee_id,r.capture_start,r.capture_end])).length)throw fail('Punch or device evidence exists for this shift; review it before cancelling.');
 const now=new Date().toISOString();
 await q("UPDATE shift_rosters SET status='Cancelled' WHERE company_id=? AND id=? AND status='Published'",[company,r.id]);
 await q('INSERT INTO shift_roster_revisions(id,company_id,roster_id,before_data,after_data,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),company,r.id,JSON.stringify(r),JSON.stringify({kind:'weekly_off_cancelled',policyId,rosterFingerprint:fingerprint,status:'Cancelled'}),reason,user.id,now]);
 await audit(q,user,'roster.weekly_off_cancelled',r.id);
 return {rosterId:r.id,replayed:false};
}
