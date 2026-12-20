import {evaluateOutcomeEvidence} from '../attendance/outcomeEvidence.js';
export async function calculateRosterDetails(db,company,ids,date,zone,now=Date.now()){
 const empty=()=>({metrics:{'Shift present':0,'Shift late':0,'Shift punch exceptions':0,'Leave/punch conflicts':0},rostered:new Set(),punched:new Set(),missing:new Set(),pending:new Set(),candidates:[]});if(!ids.length)return empty();
 const marks=ids.map(()=>'?').join(',');
 const rosters=await db.query(`SELECT r.*,m.punch_mode,m.auto_break_minutes,m.break_threshold_minutes FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id AND m.company_id=r.company_id WHERE r.company_id=? AND r.employee_id IN (${marks}) AND r.shift_date=? AND r.status='Published'`,[company,...ids,date]);
 const resultSet=empty(),metrics=resultSet.metrics;if(!rosters.length)return resultSet;
 const from=rosters.reduce((a,r)=>r.capture_start<a?r.capture_start:a,rosters[0].capture_start),to=rosters.reduce((a,r)=>r.capture_end>a?r.capture_end:a,rosters[0].capture_end);
 const punches=await db.query(`SELECT id,employee_id,occurred_at,direction,review_status,row_version FROM punches WHERE company_id=? AND employee_id IN (${marks}) AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id`,[company,...ids,from,to]);
 const leaves=await db.query(`SELECT employee_id FROM leave_requests WHERE company_id=? AND employee_id IN (${marks}) AND status='Approved' AND start_date<=? AND end_date>=?`,[company,...ids,date,date]);const onLeave=new Set(leaves.map(r=>r.employee_id));
 for(const r of rosters){resultSet.rostered.add(r.employee_id);const evidence=punches.filter(p=>p.employee_id===r.employee_id&&p.occurred_at>=r.capture_start&&p.occurred_at<r.capture_end);for(const p of evidence)if(p.review_status==='REVIEW_PENDING')resultSet.pending.add(p.id);if(!evidence.some(p=>p.review_status!=='REJECTED'))continue;resultSet.punched.add(r.employee_id);
  const evaluation=evaluateOutcomeEvidence(r,evidence,onLeave.has(r.employee_id),now),result=evaluation.result;
  resultSet.candidates.push({rosterId:r.id,employeeId:r.employee_id,outcome:result.status,evidenceHash:evaluation.hash,eligible:evaluation.eligible});
  if(result.status==='CONFLICT')metrics['Leave/punch conflicts']++;
  if(result.status==='PRESENT')metrics['Shift present']++;if(result.status==='LATE')metrics['Shift late']++;
  if(result.exceptions.length && now>=Date.parse(r.capture_end)&&result.status!=='CONFLICT'){metrics['Shift punch exceptions']++;resultSet.missing.add(r.employee_id);}
 }return resultSet;
}
export async function calculateRosterMetrics(db,company,ids,date,zone,now){return (await calculateRosterDetails(db,company,ids,date,zone,now)).metrics;
}
