import {evaluateOutcomeEvidence} from '../attendance/outcomeEvidence.js';
const evidenceShape=arr=>arr.map(p=>({id:p.id,occurred_at:p.occurred_at,direction:p.direction})).sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)||a.id.localeCompare(b.id));
export async function loadConfirmedPayrollOutcomes(q,company,period,snapshot){
 const start=period+'-01',next=new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),1)).toISOString().slice(0,10);
 const rows=await q('SELECT id,roster_id,employee_id,attendance_date,outcome,evidence_hash,confirmed_by,confirmed_at FROM attendance_outcome_confirmations c WHERE c.company_id=? AND c.attendance_date>=? AND c.attendance_date<? AND NOT EXISTS (SELECT 1 FROM attendance_outcome_confirmation_voids v WHERE v.company_id=c.company_id AND v.confirmation_id=c.id) ORDER BY c.roster_id,c.confirmed_at DESC,c.id DESC',[company,start,next]);
 const byRoster=new Map();for(const row of rows){if(!byRoster.has(row.roster_id))byRoster.set(row.roster_id,[]);byRoster.get(row.roster_id).push(row)}
 const shifts=new Map((snapshot.shifts||[]).map(r=>[r.id,r])),confirmed=[],stale=[];
 for(const [rosterId,items] of byRoster){
  const roster=(await q('SELECT r.*,m.punch_mode,m.auto_break_minutes,m.break_threshold_minutes FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id AND m.company_id=r.company_id WHERE r.company_id=? AND r.id=?',[company,rosterId]))[0],captured=shifts.get(rosterId);
  if(!roster||!captured){stale.push(rosterId);continue}
  const punches=await q('SELECT id,occurred_at,direction,review_status,row_version FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id',[company,roster.employee_id,roster.capture_start,roster.capture_end]);
  const leave=await q("SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status='Approved' AND start_date<=? AND end_date>=?",[company,roster.employee_id,roster.shift_date,roster.shift_date]);
  const r=evaluateOutcomeEvidence(roster,punches,leave.length>0);
  const sameRoster=['employee_id','shift_date','shift_start','shift_end','capture_start','capture_end','grace_minutes'].every(k=>String(roster[k]??'')===String(captured[k]??''));
  const samePunches=JSON.stringify(evidenceShape(punches))===JSON.stringify(evidenceShape(captured.punches||[]));
  const match=items.find(x=>x.evidence_hash===r.hash&&x.outcome===r.result.status&&x.employee_id===roster.employee_id&&x.attendance_date===roster.shift_date);
  if(!r.eligible||!sameRoster||!samePunches||!match){stale.push(rosterId);continue}
  confirmed.push({id:match.id,rosterId,employeeId:match.employee_id,date:match.attendance_date,outcome:match.outcome,workedMinutes:r.result.netWorkedMinutes,evidenceHash:match.evidence_hash,confirmedBy:match.confirmed_by,confirmedAt:match.confirmed_at});
 }
 confirmed.sort((a,b)=>a.rosterId.localeCompare(b.rosterId));return {confirmed,staleCount:stale.length};
}
