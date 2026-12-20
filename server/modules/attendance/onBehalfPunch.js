import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {approvalTeamPredicate} from './approvalTeamScope.js';
import {siteLocalDateTime} from '../../domain/site-time.js';
import {sealedPeriodForPunch} from '../../sealed-time.js';
import {evaluateRegularizationPolicy} from '../../regularization-policy.js';
import {REGULARIZATION_CATEGORIES} from '../../regularization.js';

const fail=(message,status)=>Object.assign(new Error(message),{status});
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(`${v}T00:00:00Z`);return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v},'Invalid date.');
const time=z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/,'Use HH:MM time.');

async function siteForDate(q,c,employee,day){
 const rows=await q('SELECT a.site_id,s.name,s.time_zone AS zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)',[c,employee,day,day]);
 if(rows.length!==1)throw fail('An unambiguous site assignment and time zone are required for each date.',409);
 const history=await q('SELECT time_zone FROM site_time_zones WHERE company_id=? AND site_id=? AND effective_from<=? ORDER BY effective_from DESC LIMIT 1',[c,rows[0].site_id,day]);
 const zone=history[0]?.time_zone||rows[0].zone;
 if(!zone)throw fail('An unambiguous site assignment and time zone are required for each date.',409);
 return {...rows[0],zone};
}

export function checkedInstant(day,hhmm,zone){
 let iso;try{iso=siteLocalDateTime(day,hhmm,zone)}catch{throw fail('The site time zone is invalid.',409)}
 const format=new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const target=`${day} ${hhmm}`;
 const local=instant=>{const p=Object.fromEntries(format.formatToParts(new Date(instant)).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`};
 const ms=Date.parse(iso);
 if(local(ms)!==target)throw fail('This local time does not exist in the site time zone.',400);
 for(let delta=-180;delta<=180;delta+=15)if(delta!==0&&local(ms+delta*60000)===target)throw fail('This local time is ambiguous in the site time zone; choose another time.',400);
 return iso;
}

export function registerOnBehalfPunch(app,{db,auth,wrap,audit}){
 app.post('/api/team/regularizations/on-behalf',auth,wrap(async(req,res)=>{
  if(!req.user.roles.includes('manager'))throw fail('Manager access required.',403);
  if(!['sqlite','mssql'].includes(db.provider))throw fail('On-behalf requests require a verified provider.',409);
  const d=z.object({employeeId:z.string().uuid(),date,time,direction:z.enum(['IN','OUT']),outDate:date.optional(),outTime:time.optional(),requestMode:z.enum(['single','full_day','partial_hours']).default('single'),category:z.enum(REGULARIZATION_CATEGORIES).default('forgot_punch'),reason:z.string().trim().min(3).max(500)}).strict().parse(req.body);
  const id=randomUUID(),c=req.user.company_id;let siteName;
  await db.scopedTransaction(req.user,async q=>{
   await q('UPDATE companies SET name=name WHERE id=?',[c]);
   const me=await q("SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status='Active'",[req.user.id,c]);
   if(!me.length)throw fail('No active employee is linked to this manager account.',403);
   if(me[0].id===d.employeeId)throw fail('Submit personal requests from My Workspace.',403);
   const scope=await approvalTeamPredicate(q,c,me[0].id,'e.id','e.company_id');
   if(!(await q(`SELECT e.id FROM employees e WHERE e.company_id=? AND e.id=? AND e.status='Active' AND ${scope}`,[c,d.employeeId])).length)throw fail('Employee not found in your authorized team.',404);
   const site=await siteForDate(q,c,d.employeeId,d.date);siteName=site.name;
   const inIso=checkedInstant(d.date,d.time,site.zone),paired=d.requestMode!=='single';
   if(Date.parse(inIso)>Date.now())throw fail('The proposed punch time cannot be in the future.',400);
   let outIso=null,outDay=d.date;
   if(paired){
    if(!d.outTime||!d.outDate)throw fail('Paired regularization requires an OUT date and time.',400);
    outDay=d.outDate;const outSite=await siteForDate(q,c,d.employeeId,outDay);
    if(outSite.site_id!==site.site_id||outSite.zone!==site.zone)throw fail('Split requests across site or time-zone changes.',409);
    outIso=checkedInstant(outDay,d.outTime,outSite.zone);
    if(Date.parse(outIso)>Date.now()||Date.parse(outIso)<=Date.parse(inIso)||Date.parse(outIso)-Date.parse(inIso)>86400000)throw fail('OUT must be after IN, in the past, and within 24 hours.',400);
   }
   const dates=new Set([d.date,outDay]);
   for(const instant of [inIso,...(outIso?[outIso]:[])]){
    const sealed=await sealedPeriodForPunch(q,c,d.employeeId,instant);if(sealed)throw fail(`Period ${sealed} is sealed.`,409);
    const shifts=await q('SELECT shift_date FROM active_shift_rosters WHERE company_id=? AND employee_id=? AND capture_start<=? AND capture_end>?',[c,d.employeeId,instant,instant]);
    for(const shift of shifts)dates.add(shift.shift_date);
   }
   for(const day of dates){const locks=await q("SELECT p.state FROM payroll_period_drafts d JOIN payroll_reconciliation p ON p.company_id=d.company_id AND p.draft_id=d.id WHERE d.company_id=? AND d.period=? AND p.state IN ('Closing','Sealed')",[c,day.slice(0,7)]);if(locks.length)throw fail(`Period ${day.slice(0,7)} is locked.`,409)}
   const dir=paired?'IN':d.direction;
   for(const [instant,direction] of [[inIso,dir],...(outIso?[[outIso,'OUT']]:[])]){
    const exists=await q('SELECT id FROM punches WHERE company_id=? AND employee_id=? AND occurred_at=? AND direction=?',[c,d.employeeId,instant,direction]);
    if(exists.length)throw fail('An identical punch already exists.',409);
    const pending=await q("SELECT id FROM regularization_requests WHERE company_id=? AND employee_id=? AND status='Pending' AND ((occurred_at=? AND direction=?) OR (pair_out_at=? AND ?='OUT'))",[c,d.employeeId,instant,direction,instant,direction]);
    if(pending.length)throw fail('A pending correction already includes this punch.',409);
   }
   const policy=await evaluateRegularizationPolicy(q,c,d.employeeId,{occurredAt:inIso,outOccurredAt:outIso,direction:dir,requestMode:d.requestMode,category:d.category,siteDate:d.date,timeZone:site.zone});
   if(!policy.allowed)throw fail(policy.reason||'Request is outside regularization policy.',policy.statusCode||409);
   await q('INSERT INTO regularization_requests(id,company_id,employee_id,occurred_at,direction,request_mode,pair_out_at,category,location_note,reason,status,submitted_by,submitted_at,auto_approved,policy_id,rule_matched) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[id,c,d.employeeId,inIso,dir,d.requestMode,outIso,d.category,`Submitted by manager · ${site.name}`,d.reason,'Pending',req.user.id,new Date().toISOString(),0,policy.policyId||null,policy.ruleMatched||null]);
   await audit(q,req.user,'regularization.requested_on_behalf',id);
  });
  res.status(201).json({id,status:'Pending',siteName});
 }));
}
