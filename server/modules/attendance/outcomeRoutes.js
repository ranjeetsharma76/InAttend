import {requestScopedDb} from '../../db-scoped-view.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {evaluateOutcomeEvidence} from './outcomeEvidence.js';
import {calculateRosterDetails} from '../digest/rosterMetrics.js';
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export function registerOutcomeRoutes(app,{db,auth,can,wrap,audit}){
 const access=[auth,can('attendance.write')];
 app.get('/api/digest/shift-outcomes',...access,wrap(async(req,res)=>{
  if(req.siteScope)throw fail('Company-wide attendance administration required.',403);
  const d=z.object({siteId:z.string().uuid(),date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25)}).parse(req.query),c=req.user.company_id;
  if(!Number.isFinite(Date.parse(d.date+'T00:00:00Z'))||new Date(d.date+'T00:00:00Z').toISOString().slice(0,10)!==d.date)throw fail('Invalid date.');
  const site=(await requestScopedDb(db,req.user).query('SELECT time_zone FROM sites WHERE company_id=? AND id=?',[c,d.siteId]))[0];if(!site)throw fail('Site not found.',404);
  const where="FROM active_shift_rosters r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.company_id=? AND r.shift_date=? AND r.status='Published' AND EXISTS (SELECT 1 FROM employee_assignments a WHERE a.company_id=r.company_id AND a.employee_id=r.employee_id AND a.site_id=? AND a.effective_from<=r.shift_date AND (a.effective_to IS NULL OR a.effective_to>=r.shift_date))";
  const args=[c,d.date,d.siteId];const rows=await requestScopedDb(db,req.user).query(`SELECT r.id,r.employee_id,e.display_name ${where} ORDER BY e.display_name,r.id LIMIT ? OFFSET ?`,[...args,d.pageSize,(d.page-1)*d.pageSize]);const total=(await requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS n ${where}`,args))[0].n;
  const detail=await calculateRosterDetails(requestScopedDb(db,req.user),c,rows.map(r=>r.employee_id),d.date,site.time_zone);const byId=new Map(detail.candidates.map(x=>[x.rosterId,x]));
  const existing=rows.length?await requestScopedDb(db,req.user).query(`SELECT c.id,c.roster_id,c.evidence_hash,c.outcome FROM attendance_outcome_confirmations c WHERE c.company_id=? AND c.roster_id IN (${rows.map(()=>'?').join(',')}) AND NOT EXISTS (SELECT 1 FROM attendance_outcome_confirmation_voids v WHERE v.company_id=c.company_id AND v.confirmation_id=c.id) ORDER BY c.confirmed_at DESC,c.id DESC`,[c,...rows.map(r=>r.id)]):[];
  res.json({items:rows.map(r=>{const candidate=byId.get(r.id),confirmed=candidate&&existing.some(x=>x.roster_id===r.id&&x.evidence_hash===candidate.evidenceHash&&x.outcome===candidate.outcome);return {rosterId:r.id,employee:r.display_name,outcome:candidate?.outcome||'NO_EVIDENCE',evidenceHash:candidate?.evidenceHash||null,eligible:!!candidate?.eligible,confirmed:!!confirmed,staleConfirmationId:confirmed?null:(existing.find(x=>x.roster_id===r.id)?.id||null)}}),total:Number(total),page:d.page,pageSize:d.pageSize});
 }));
 app.post('/api/digest/shift-outcomes/confirmations/:id/void',...access,wrap(async(req,res)=>{
  if(req.siteScope)throw fail('Company-wide attendance administration required.',403);
  const d=z.object({reason:z.string().trim().min(3).max(500)}).strict().parse(req.body),c=req.user.company_id;
  const out=await requestScopedDb(db,req.user).transaction(async q=>{await q('UPDATE companies SET name=name WHERE id=?',[c]);const confirmation=(await q('SELECT id,employee_id,attendance_date FROM attendance_outcome_confirmations WHERE company_id=? AND id=?',[c,req.params.id]))[0];if(!confirmation)throw fail('Confirmation not found.',404);
   const self=await q('SELECT employee_id FROM employee_accounts WHERE company_id=? AND user_id=?',[c,req.user.id]);if(self.some(x=>x.employee_id===confirmation.employee_id))throw fail('You cannot void your own attendance confirmation.',403);
   const locked=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation s ON s.draft_id=d.id AND s.company_id=d.company_id WHERE d.company_id=? AND d.period=? AND s.state IN ('Closing','Sealed')",[c,confirmation.attendance_date.slice(0,7)]);if(locked.length)throw fail('Attendance period is closing or sealed.',409);
   const existing=(await q('SELECT id FROM attendance_outcome_confirmation_voids WHERE company_id=? AND confirmation_id=?',[c,confirmation.id]))[0];if(existing)return {id:existing.id,replayed:true};const id=randomUUID();await q('INSERT INTO attendance_outcome_confirmation_voids(id,company_id,confirmation_id,reason,voided_by,voided_at) VALUES(?,?,?,?,?,?)',[id,c,confirmation.id,d.reason,req.user.id,new Date().toISOString()]);await audit(q,req.user,'attendance.outcome_confirmation_voided',id);return {id,replayed:false};
  });res.json(out);
 }));
 app.post('/api/digest/shift-outcomes/:id/confirm',...access,wrap(async(req,res)=>{
  if(req.siteScope)throw fail('Company-wide attendance administration required.',403);
  const d=z.object({evidenceHash:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(3).max(500)}).strict().parse(req.body),c=req.user.company_id;
  const out=await requestScopedDb(db,req.user).transaction(async q=>{await q('UPDATE companies SET name=name WHERE id=?',[c]);const r=(await q('SELECT r.*,m.punch_mode,m.auto_break_minutes,m.break_threshold_minutes FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id AND m.company_id=r.company_id WHERE r.company_id=? AND r.id=?',[c,req.params.id]))[0];if(!r)throw fail('Roster not found.',404);
   const self=await q('SELECT employee_id FROM employee_accounts WHERE company_id=? AND user_id=?',[c,req.user.id]);if(self.some(x=>x.employee_id===r.employee_id))throw fail('You cannot confirm your own attendance.',403);
   const locked=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation s ON s.draft_id=d.id AND s.company_id=d.company_id WHERE d.company_id=? AND d.period=? AND s.state IN ('Closing','Sealed')",[c,r.shift_date.slice(0,7)]);if(locked.length)throw fail('Attendance period is closing or sealed.',409);
   const punches=await q('SELECT id,occurred_at,direction,review_status,row_version FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id',[c,r.employee_id,r.capture_start,r.capture_end]);const leave=await q("SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status='Approved' AND start_date<=? AND end_date>=?",[c,r.employee_id,r.shift_date,r.shift_date]);
   const evidence=evaluateOutcomeEvidence(r,punches,leave.length>0);if(evidence.hash!==d.evidenceHash)throw fail('Attendance evidence changed. Reload before confirming.',409);if(!evidence.eligible)throw fail('Only completed, conflict-free shifts with reviewed evidence can be confirmed.',409);
   const existing=(await q('SELECT id,outcome FROM attendance_outcome_confirmations WHERE company_id=? AND roster_id=? AND evidence_hash=?',[c,r.id,evidence.hash]))[0];if(existing){const voided=await q('SELECT id FROM attendance_outcome_confirmation_voids WHERE company_id=? AND confirmation_id=?',[c,existing.id]);if(voided.length)throw fail('This evidence was voided; update and review the evidence before confirming again.',409);return {id:existing.id,outcome:existing.outcome,replayed:true};}
   const id=randomUUID();await q('INSERT INTO attendance_outcome_confirmations(id,company_id,roster_id,employee_id,attendance_date,outcome,evidence_hash,reason,confirmed_by,confirmed_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[id,c,r.id,r.employee_id,r.shift_date,evidence.result.status,evidence.hash,d.reason,req.user.id,new Date().toISOString()]);await audit(q,req.user,'attendance.outcome_confirmed',id);return {id,outcome:evidence.result.status,replayed:false};
  });res.json(out);
 }));
}
