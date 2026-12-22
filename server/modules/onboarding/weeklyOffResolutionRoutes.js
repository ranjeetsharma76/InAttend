import {requestScopedDb} from '../../db-scoped-view.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {weeklyOffRosterImpact} from './weeklyOffImpact.js';
import {activeKeepRevision,loadKeepRevisions,rosterFingerprint} from './rosterKeep.js';
import {assertEmployeeSiteRange} from '../../site-scope.js';
import {rescheduleWeeklyOffConflict} from './weeklyOffReschedule.js';
import {cancelWeeklyOffConflict} from './weeklyOffCancel.js';
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export function registerWeeklyOffResolutionRoutes(app,{db,auth,canAtSite,wrap,audit}){
 app.post('/api/rosters/:id/weekly-off-cancel',auth,canAtSite('attendance.write'),wrap(async(req,res)=>{
  const d=z.object({policyId:z.string().uuid(),fingerprint:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(3).max(500)}).strict().parse(req.body);
  if(!['sqlite','mssql'].includes(db.provider))throw fail('Roster cancellation is unavailable for this database provider.',409);
  res.json(await requestScopedDb(db,req.user).transaction(q=>cancelWeeklyOffConflict(q,{company:req.user.company_id,user:req.user,siteScope:req.siteScope,rosterId:req.params.id,...d,audit})));
 }));
 app.post('/api/rosters/:id/weekly-off-reschedule',auth,canAtSite('attendance.write'),wrap(async(req,res)=>{
  const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const d=new Date(s+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s},'Invalid date');
  const d=z.object({policyId:z.string().uuid(),fingerprint:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(3).max(500),targetDate:date}).strict().parse(req.body);
  if(!['sqlite','mssql'].includes(db.provider))throw fail('Roster rescheduling is unavailable for this database provider.',409);
  const result=await requestScopedDb(db,req.user).transaction(q=>rescheduleWeeklyOffConflict(q,{company:req.user.company_id,user:req.user,siteScope:req.siteScope,rosterId:req.params.id,...d,audit}));res.json(result);
 }));
 app.get('/api/rosters/weekly-off-conflicts',auth,canAtSite('attendance.write'),wrap(async(req,res)=>{
  const d=z.object({siteId:z.string().uuid(),page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25)}).parse(req.query),c=req.user.company_id;if(req.siteScope&&!req.siteScope.includes(d.siteId))throw fail('Site not found.',404);
  const site=(await requestScopedDb(db,req.user).query('SELECT time_zone FROM sites WHERE company_id=? AND id=?',[c,d.siteId]))[0];if(!site)throw fail('Site not found.',404);
  const policy=(await requestScopedDb(db,req.user).query('SELECT * FROM site_weekly_off_policies WHERE company_id=? AND site_id=? ORDER BY row_version DESC LIMIT 1',[c,d.siteId]))[0];if(!policy)return res.json({items:[],total:0,page:d.page,pageSize:d.pageSize});
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:site.time_zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),from=policy.effective_from>today?policy.effective_from:today;
  const impact=await weeklyOffRosterImpact(requestScopedDb(db,req.user).query,c,d.siteId,from,JSON.parse(policy.weekly_off_json),{includeRows:true}),keeps=await loadKeepRevisions(requestScopedDb(db,req.user).query,c,impact.rows.map(r=>r.id));
  const remaining=impact.rows.filter(r=>r.status==='Published'&&Date.parse(r.shift_start)>Date.now()&&!activeKeepRevision(keeps.get(r.id)||[],r,policy.id));
  res.json({items:remaining.slice((d.page-1)*d.pageSize,d.page*d.pageSize).map(r=>({rosterId:r.id,employee:r.display_name,date:r.shift_date,status:r.status,fingerprint:rosterFingerprint(r),policyId:policy.id})),total:remaining.length,page:d.page,pageSize:d.pageSize});
 }));
 app.post('/api/rosters/:id/weekly-off-keep',auth,canAtSite('attendance.write'),wrap(async(req,res)=>{
  const d=z.object({policyId:z.string().uuid(),fingerprint:z.string().regex(/^[a-f0-9]{64}$/),reason:z.string().trim().min(3).max(500)}).strict().parse(req.body),c=req.user.company_id;
  const result=await requestScopedDb(db,req.user).transaction(async q=>{await q('UPDATE companies SET name=name WHERE id=?',[c]);const roster=(await q('SELECT * FROM shift_rosters WHERE company_id=? AND id=?',[c,req.params.id]))[0];if(!roster)throw fail('Roster not found.',404);await assertEmployeeSiteRange(q,c,roster.employee_id,roster.shift_date,roster.shift_date,req.siteScope);
   const me=await q('SELECT employee_id FROM employee_accounts WHERE company_id=? AND user_id=?',[c,req.user.id]);if(me.some(x=>x.employee_id===roster.employee_id))throw fail('You cannot approve your own roster exception.',403);
   if(roster.status!=='Published'||Date.parse(roster.shift_start)<=Date.now())throw fail('Only future published shifts can be retained.',409);
   const locks=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation r ON r.company_id=d.company_id AND r.draft_id=d.id WHERE d.company_id=? AND d.period=? AND r.state IN ('Closing','Sealed')",[c,roster.shift_date.slice(0,7)]);if(locks.length)throw fail('The attendance period is closing or sealed.',409);
   if(rosterFingerprint(roster)!==d.fingerprint)throw fail('Roster changed; reload before deciding.',409);
   const assignment=await q('SELECT site_id FROM employee_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)',[c,roster.employee_id,roster.shift_date,roster.shift_date]);if(assignment.length!==1)throw fail('An unambiguous site assignment is required.',409);
   const policy=(await q('SELECT * FROM site_weekly_off_policies WHERE company_id=? AND site_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1',[c,assignment[0].site_id,roster.shift_date]))[0];if(!policy||policy.id!==d.policyId||!JSON.parse(policy.weekly_off_json).includes(new Date(roster.shift_date+'T12:00:00Z').getUTCDay()))throw fail('The weekly-off policy changed; reload the conflict.',409);
   const overrides=await q('SELECT id FROM employee_shift_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?) AND weekly_off_json IS NOT NULL',[c,roster.employee_id,roster.shift_date,roster.shift_date]);if(overrides.length)throw fail('An explicit shift schedule takes precedence; reload the conflict.',409);
   const revisions=await loadKeepRevisions(q,c,[roster.id]);if(activeKeepRevision(revisions.get(roster.id)||[],roster,policy.id))return {replayed:true};
   const now=new Date().toISOString(),after={kind:'weekly_off_keep',policyId:policy.id,rosterFingerprint:d.fingerprint};await q('INSERT INTO shift_roster_revisions(id,company_id,roster_id,before_data,after_data,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),c,roster.id,JSON.stringify({status:roster.status,shiftDate:roster.shift_date}),JSON.stringify(after),d.reason,req.user.id,now]);await audit(q,req.user,'roster.weekly_off_kept',roster.id);return {replayed:false};
  });res.json(result);
 }));
}
