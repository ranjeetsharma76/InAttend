import {summarizePunches} from '../../domain/attendance.js';
import {createHash} from 'node:crypto';
import {evaluateDailyAttendance} from '../../../shared/attendance/punchCalculator.js';
export function evaluateOutcomeEvidence(roster,punches,onLeave,now=Date.now()){
 const evidence=[...punches].map(p=>({id:p.id,occurred_at:p.occurred_at,direction:p.direction,review_status:p.review_status||'NONE',row_version:p.row_version??null})).sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)||a.id.localeCompare(b.id));
 const fields=['id','employee_id','shift_date','status','shift_start','shift_end','capture_start','capture_end','grace_minutes','half_day_minutes','min_present_minutes','shift_master_id','shift_version','updated_at','punch_mode','auto_break_minutes','break_threshold_minutes'];
 const snapshot=Object.fromEntries(fields.map(k=>[k,roster[k]??null]));
 const hash=createHash('sha256').update(JSON.stringify({roster:snapshot,evidence,onLeave:Boolean(onLeave)})).digest('hex');
 const result=evaluateDailyAttendance({punchMode:roster.punch_mode||'FIRST_LAST',punches:evidence,shift:{shiftStartUtc:roster.shift_start,shiftEndUtc:roster.shift_end,captureStartUtc:roster.capture_start,captureEndUtc:roster.capture_end},autoBreakMinutes:Number(roster.auto_break_minutes||0),breakThresholdMinutes:Number(roster.break_threshold_minutes||360),graceMinutes:Number(roster.grace_minutes||0),halfDayMinutes:Number(roster.half_day_minutes||240),minPresentMinutes:Number(roster.min_present_minutes||420),onApprovedLeave:onLeave});
 const pending=evidence.some(p=>p.review_status==='REVIEW_PENDING');
 const accepted=evidence.filter(p=>p.review_status!=='REJECTED');
 const invalidPairs=(roster.punch_mode||'FIRST_LAST')!=='SINGLE_PUNCH'&&summarizePunches(accepted).exceptions.length>0;
 const eligible=roster.status==='Published'&&Number.isFinite(Date.parse(roster.capture_end))&&now>=Date.parse(roster.capture_end)&&!pending&&!onLeave&&!invalidPairs&&result.exceptions.length===0&&evidence.some(p=>p.review_status!=='REJECTED')&&['PRESENT','LATE','HALF_DAY'].includes(result.status);
 return {hash,result,eligible};
}
