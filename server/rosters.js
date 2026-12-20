import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {previewShift} from './domain/attendance.js';
import {siteDay} from './domain/site-time.js';
import {assertRosterSlotAvailable} from './modules/attendance/rosterSlot.js';
import {requestScopedDb} from './db-scoped-view.js';
const fail=(message,status)=>Object.assign(new Error(message),{status});
const day=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>{const d=new Date(s+'T00:00:00.000Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===s},'Invalid date');
const input=z.object({employeeId:z.string().uuid(),date:day,shiftStart:z.string().datetime({offset:true}),shiftEnd:z.string().datetime({offset:true}),captureStart:z.string().datetime({offset:true}),captureEnd:z.string().datetime({offset:true}),graceMinutes:z.number().int().min(0).max(180)});
export function registerRosters(app,{db,auth,can,canAtSite,canAtSiteRead=canAtSite,wrap,audit}){
 const linked=async user=>{const x=await requestScopedDb(db,user).query('SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?',[user.id,user.company_id,'Active']);if(!x.length)throw fail('No active employee is linked to this account.',403);return x[0].id};
 async function outcomes(company,employee,from,to,q){
  const rows=await q('SELECT r.*,m.name AS shift_name FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id AND m.company_id=r.company_id WHERE r.company_id=? AND r.employee_id=? AND r.shift_date>=? AND r.shift_date<=? ORDER BY r.shift_date',[company,employee,from,to]),results=[];
  for(const r of rows){
   const punches=await q('SELECT id,occurred_at,direction FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id',[company,employee,r.capture_start,r.capture_end]);
   const preview=previewShift({shiftStartUtc:r.shift_start,shiftEndUtc:r.shift_end,captureStartUtc:r.capture_start,captureEndUtc:r.capture_end,punches});
   const leave=await q('SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status=? AND start_date<=? AND end_date>=?',[company,employee,'Approved',r.shift_date,r.shift_date]);
   const holiday=await q('SELECT id FROM leave_holidays WHERE company_id=? AND holiday_date=?',[company,r.shift_date]);
   const optional=await q('SELECT h.id FROM optional_holidays h JOIN holiday_requests x ON x.holiday_id=h.id AND x.company_id=h.company_id WHERE x.company_id=? AND x.employee_id=? AND x.status=? AND h.holiday_date=?',[company,employee,'Approved',r.shift_date]);
   const first=punches.find(p=>p.direction==='IN'),finished=Date.now()>=Date.parse(r.capture_end);let outcome;
   if(first&&leave.length)outcome='Leave / punch conflict';
   else if(!first&&punches.length)outcome='Needs review';
   else if(!first&&(leave.length||holiday.length||optional.length))outcome='Excused';
   else if(!first)outcome=finished?'Absent':'Awaiting punch';
   else if(preview.exceptions.some(x=>x!=='Missing OUT punch'))outcome='Needs review';
   else if(finished&&preview.exceptions.length)outcome='Incomplete';
   else outcome=Date.parse(first.occurred_at)>Date.parse(r.shift_start)+Number(r.grace_minutes)*60000?'Late':'Present';
   results.push({id:r.id,date:r.shift_date,start:r.shift_start,end:r.shift_end,shiftName:r.shift_name,captureStart:r.capture_start,captureEnd:r.capture_end,graceMinutes:Number(r.grace_minutes),outcome,workedMinutes:preview.workedMinutes,exceptions:preview.exceptions});
  }
  return results;
 }
 async function save(q,user,d,id,old,reason,scope){
  const lock=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation s ON s.draft_id=d.id AND s.company_id=d.company_id WHERE d.company_id=? AND s.state='Closing' AND (d.period=? OR d.period=?)",[user.company_id,d.date.slice(0,7),old?.shift_date?.slice(0,7)||d.date.slice(0,7)]);if(lock.length)throw fail('Roster changes are locked during period reconciliation.',409);
  const times=[d.shiftStart,d.shiftEnd,d.captureStart,d.captureEnd].map(x=>new Date(x).toISOString()),[start,end,captureStart,captureEnd]=times;
  try{previewShift({shiftStartUtc:start,shiftEndUtc:end,captureStartUtc:captureStart,captureEndUtc:captureEnd,punches:[]})}catch(e){throw fail(e.message,400)}
   const e=await q('SELECT id FROM employees WHERE company_id=? AND id=? AND status=?',[user.company_id,d.employeeId,'Active']);if(!e.length)throw fail('Employee not found.',404);
   const sites=await q('SELECT s.id AS site_id,COALESCE((SELECT z.time_zone FROM site_time_zones z WHERE z.site_id=s.id AND z.company_id=s.company_id AND z.effective_from<=? ORDER BY z.effective_from DESC LIMIT 1),s.time_zone) AS time_zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)',[d.date,user.company_id,d.employeeId,d.date,d.date]);if(sites.length!==1)throw fail(scope?'Employee or site not found.':'An unambiguous site assignment is required.',scope?404:409);if(scope&&!scope.includes(sites[0].site_id))throw fail('Employee or site not found.',404);
   if(scope&&old){const prior=await q('SELECT site_id FROM employee_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)',[user.company_id,old.employee_id,old.shift_date,old.shift_date]);if(prior.length!==1||!scope.includes(prior[0].site_id))throw fail('Roster not found.',404)}
   const w=siteDay(d.date,sites[0].time_zone);if(start<w.from||start>=w.to)throw fail('Shift start must fall on the roster date in the assigned site time zone.',400);
   const clashes=await q('SELECT id FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND id<>? AND (shift_date=? OR (capture_start<? AND capture_end>?))',[user.company_id,d.employeeId,id,d.date,captureEnd,captureStart]);if(clashes.length)throw fail('A roster or capture window already overlaps.',409);
   await assertRosterSlotAvailable(q,user.company_id,d.employeeId,d.date);
   if(old){await q('UPDATE shift_rosters SET shift_date=?,shift_start=?,shift_end=?,capture_start=?,capture_end=?,grace_minutes=? WHERE id=? AND company_id=?',[d.date,start,end,captureStart,captureEnd,d.graceMinutes,id,user.company_id]);await q('INSERT INTO shift_roster_revisions(id,company_id,roster_id,before_data,after_data,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?,?)',[randomUUID(),user.company_id,id,JSON.stringify(old),JSON.stringify({...d,shiftStart:start,shiftEnd:end,captureStart,captureEnd}),reason,user.id,new Date().toISOString()]);await audit(q,user,'roster.updated',id)}
   else{await q('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[id,user.company_id,d.employeeId,d.date,start,end,captureStart,captureEnd,d.graceMinutes,new Date().toISOString(),user.id]);await audit(q,user,'roster.assigned',id)}
 }
 app.post('/api/rosters',auth,canAtSite('attendance.write'),wrap(async(req,res)=>{
  const d=input.parse(req.body),id=randomUUID();await db.scopedTransaction(req.user,async q=>{await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);await save(q,req.user,d,id,null,null,req.siteScope)});res.status(201).json({id})
 }));
 app.post('/api/rosters/batch',auth,canAtSite('attendance.write'),wrap(async(req,res)=>{const d=z.object({rosters:z.array(input).min(1).max(62)}).parse(req.body);await db.scopedTransaction(req.user,async q=>{await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);for(const row of d.rosters)await save(q,req.user,row,randomUUID(),null,null,req.siteScope)});res.status(201).json({created:d.rosters.length})}));
 app.put('/api/rosters/:id',auth,canAtSite('attendance.write'),wrap(async(req,res)=>{const d=input.extend({reason:z.string().trim().min(1).max(500)}).parse(req.body);await db.scopedTransaction(req.user,async q=>{await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);const rows=await q('SELECT * FROM active_shift_rosters WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!rows.length)throw fail('Roster not found.',404);const old=rows[0];if(req.siteScope){const prior=await q('SELECT site_id FROM employee_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)',[req.user.company_id,old.employee_id,old.shift_date,old.shift_date]);if(prior.length!==1||!req.siteScope.includes(prior[0].site_id))throw fail('Roster not found.',404)}if(old.employee_id!==d.employeeId)throw fail('Roster employee cannot be changed.',400);if(Date.parse(old.capture_start)<=Date.now()||Date.parse(d.captureStart)<=Date.now())throw fail('Only future roster windows can be edited; past evidence requires review.',409);await save(q,req.user,d,old.id,old,d.reason,req.siteScope)});res.status(204).end()}));
 app.get('/api/self/rosters',auth,wrap(async(req,res)=>{const from=day.parse(req.query.from),to=day.parse(req.query.to);if(to<from||Date.parse(to)-Date.parse(from)>61*86400000)throw fail('Invalid date range.',400);const employee=await linked(req.user);res.json(await db.scopedTransaction(req.user,q=>outcomes(req.user.company_id,employee,from,to,q)))}));
 app.get('/api/team/rosters',auth,wrap(async(req,res)=>{
  if(!req.user.roles.includes('manager'))throw fail('Manager access required.',403);
  const date=day.parse(req.query.date),manager=await linked(req.user),company=req.user.company_id;
  const members=await db.scopedTransaction(req.user,async q=>{
   const team=await q('SELECT e.id,e.display_name,e.employee_number FROM reporting_lines r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.company_id=? AND r.manager_employee_id=? AND e.status=? ORDER BY e.display_name',[company,manager,'Active']);
   const result=[];
   for(const member of team){const roster=await outcomes(company,member.id,date,date,q);result.push({...member,roster:roster[0]||null})}
   return result;
  });
  res.json({date,members});
 }));
 app.get('/api/rosters',auth,canAtSiteRead('attendance.read'),wrap(async(req,res)=>{
  const employee=z.string().uuid().parse(req.query.employeeId),from=day.parse(req.query.from),to=day.parse(req.query.to);if(to<from||Date.parse(to)-Date.parse(from)>61*86400000)throw fail('Invalid date range.',400);
  const read=async q=>{const e=await q('SELECT id FROM employees WHERE company_id=? AND id=?',[req.user.company_id,employee]);if(!e.length)throw fail('Employee not found.',404);if(req.siteScope){const assignments=await q('SELECT site_id,effective_from,effective_to FROM employee_assignments WHERE company_id=? AND employee_id=? AND effective_from<=? AND (effective_to IS NULL OR effective_to>=?)',[req.user.company_id,employee,to,from]);for(let n=Date.parse(from+'T00:00:00Z');n<=Date.parse(to+'T00:00:00Z');n+=86400000){const date=new Date(n).toISOString().slice(0,10),matches=assignments.filter(a=>a.effective_from<=date&&(!a.effective_to||a.effective_to>=date));if(matches.length!==1||!req.siteScope.includes(matches[0].site_id))throw fail('Employee or date range not found.',404)}}return outcomes(req.user.company_id,employee,from,to,q)};
  if(req.siteScope&&!['sqlite','mssql'].includes(db.provider))throw fail('Site-scoped roster reads require a verified provider.',409);res.json(await db.scopedTransaction(req.user,read));
 }));
}
