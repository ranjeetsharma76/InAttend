import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { summarizePunches } from './domain/attendance.js';

// Read-only dashboard queries. Every value comes from persisted, company-scoped records.
// Values that the application does not track are returned as null (never as zero).
const version = (()=>{try{return JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version}catch{return 'unknown'}})();
const startedAt = new Date().toISOString();
const fail=(message,status)=>Object.assign(new Error(message),{status});
const isoDate=z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// The browser sends its local-day boundaries as UTC instants, so "today" follows the user's time zone.
function windowOf(query,maxHours){
  const d=z.object({from:z.string().datetime({offset:true}),to:z.string().datetime({offset:true})}).parse(query);
  const from=new Date(d.from),to=new Date(d.to);
  if(to<=from||to-from>maxHours*3600000)throw fail('Invalid time window.',400);
  return {from:from.toISOString(),to:to.toISOString()};
}
function validDate(value){const v=isoDate.parse(value);const t=new Date(`${v}T00:00:00.000Z`);if(!Number.isFinite(t.getTime())||t.toISOString().slice(0,10)!==v)throw fail('Invalid date.',400);return v}
const count=rows=>Number(rows[0]?.count??0);
function zoneOf(value){const zone=String(value||'UTC');try{new Intl.DateTimeFormat('en-CA',{timeZone:zone});return zone}catch{throw fail('Invalid time zone.',400)}}
// Group evidence by employee and local calendar date, then summarize each group with the canonical pairing rules.
function bucketDays(punches,timeZone){
  const fmt=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'});
  const groups=new Map();
  for(const p of punches){const key=`${p.employee_id}|${fmt.format(new Date(p.occurred_at))}`;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(p)}
  return [...groups.entries()].map(([key,list])=>{const [employee_id,date]=key.split('|');return {employee_id,date,...dayState(list)}});
}
function groupByEmployee(punches){const map=new Map();for(const p of punches){if(!map.has(p.employee_id))map.set(p.employee_id,[]);map.get(p.employee_id).push(p)}return map}
function dayState(punches){
  const sorted=[...punches].sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)||a.id.localeCompare(b.id));
  const last=sorted.at(-1)||null,firstIn=sorted.find(p=>p.direction==='IN')||null;
  return {...summarizePunches(sorted),firstInAt:firstIn?.occurred_at||null,lastPunchAt:last?.occurred_at||null,lastDirection:last?.direction||null,currentlyIn:last?.direction==='IN'};
}

export function registerDashboards(app,{db,auth,can,wrap}) {
  const linked=async user=>{const rows=await db.query('SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?',[user.id,user.company_id,'Active']);if(!rows.length)throw fail('No active employee is linked to this account.',403);return rows[0].id};
  const manager=(req,res,next)=>req.user.roles.includes('manager')?next():res.status(403).json({error:'Manager access required.'});

  // Employee: today's punch state from evidence only.
  app.get('/api/self/today',auth,wrap(async(req,res)=>{
    const employeeId=await linked(req.user),w=windowOf(req.query,48);
    const punches=await db.query('SELECT id,occurred_at,direction,source,work_mode FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id LIMIT 500',[req.user.company_id,employeeId,w.from,w.to]);
    res.json({...w,...dayState(punches),punches,note:'Evidence only. Shift, grace and attendance policy are not applied.'});
  }));
  // Employee: per-day evidence summary for a calendar range (max 62 days), bucketed in the caller's time zone.
  app.get('/api/self/days',auth,wrap(async(req,res)=>{
    const employeeId=await linked(req.user),w=windowOf(req.query,62*24),timeZone=zoneOf(req.query.timeZone);
    const punches=await db.query('SELECT id,employee_id,occurred_at,direction FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id LIMIT 5000',[req.user.company_id,employeeId,w.from,w.to]);
    res.json({...w,timeZone,days:bucketDays(punches,timeZone).map(({employee_id,...d})=>d)});
  }));
  // Employee: company calendar plus own approved leave and approved optional holidays.
  app.get('/api/self/calendar',auth,wrap(async(req,res)=>{
    const employeeId=await linked(req.user),from=validDate(req.query.from),to=validDate(req.query.to);
    if(to<from)throw fail('Invalid date range.',400);
    const [cal,holidays,optional,leave]=await Promise.all([
      db.query('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?',[req.user.company_id]),
      db.query('SELECT holiday_date,name FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=? ORDER BY holiday_date',[req.user.company_id,from,to]),
      db.query('SELECT h.holiday_date,h.name FROM optional_holidays h JOIN holiday_requests r ON r.holiday_id=h.id AND r.company_id=h.company_id WHERE r.company_id=? AND r.employee_id=? AND r.status=? AND h.holiday_date>=? AND h.holiday_date<=?',[req.user.company_id,employeeId,'Approved',from,to]),
      db.query('SELECT start_date,end_date,status FROM leave_requests WHERE company_id=? AND employee_id=? AND status IN (?,?) AND start_date<=? AND end_date>=?',[req.user.company_id,employeeId,'Approved','Pending',to,from])
    ]);
    res.json({weeklyOffDays:cal.length?JSON.parse(cal[0].weekly_off_days):null,holidays,optionalHolidays:optional,leave});
  }));
  // Upcoming company holidays (non-sensitive) for any signed-in user.
  app.get('/api/self/upcoming-holidays',auth,wrap(async(req,res)=>{
    const from=validDate(req.query.from);
    res.json(await db.query('SELECT holiday_date,name FROM leave_holidays WHERE company_id=? AND holiday_date>=? ORDER BY holiday_date LIMIT 5',[req.user.company_id,from]));
  }));

  // Manager: direct reports' status for a window, plus pending decisions.
  app.get('/api/team/overview',auth,manager,wrap(async(req,res)=>{
    const me=await linked(req.user),w=windowOf(req.query,48),date=validDate(req.query.date);
    const team=await db.query('SELECT e.id,e.display_name,e.employee_number FROM reporting_lines r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.company_id=? AND r.manager_employee_id=? AND e.status=? ORDER BY e.display_name',[req.user.company_id,me,'Active']);
    const punches=await db.query('SELECT p.id,p.employee_id,p.occurred_at,p.direction FROM punches p JOIN reporting_lines r ON r.employee_id=p.employee_id AND r.company_id=p.company_id WHERE p.company_id=? AND r.manager_employee_id=? AND p.occurred_at>=? AND p.occurred_at<? ORDER BY p.occurred_at LIMIT 20000',[req.user.company_id,me,w.from,w.to]);
    const onLeave=await db.query('SELECT l.employee_id FROM leave_requests l JOIN reporting_lines r ON r.employee_id=l.employee_id AND r.company_id=l.company_id WHERE l.company_id=? AND r.manager_employee_id=? AND l.status=? AND l.start_date<=? AND l.end_date>=?',[req.user.company_id,me,'Approved',date,date]);
    const pending=await db.query('SELECT COUNT(*) AS count,MIN(l.submitted_at) AS oldest FROM leave_requests l JOIN reporting_lines r ON r.employee_id=l.employee_id AND r.company_id=l.company_id WHERE l.company_id=? AND r.manager_employee_id=? AND l.status=?',[req.user.company_id,me,'Pending']);
    const pendingHolidays=await db.query('SELECT COUNT(*) AS count FROM holiday_requests h JOIN reporting_lines r ON r.employee_id=h.employee_id AND r.company_id=h.company_id WHERE h.company_id=? AND r.manager_employee_id=? AND h.status=?',[req.user.company_id,me,'Pending']);
    const byEmployee=groupByEmployee(punches),leaveSet=new Set(onLeave.map(x=>x.employee_id));
    const members=team.map(e=>({...e,onApprovedLeave:leaveSet.has(e.id),...dayState(byEmployee.get(e.id)||[])}));
    res.json({...w,date,teamSize:team.length,withPunch:members.filter(m=>m.punchCount>0).length,currentlyIn:members.filter(m=>m.currentlyIn).length,onApprovedLeave:members.filter(m=>m.onApprovedLeave).length,noPunchNoLeave:members.filter(m=>!m.punchCount&&!m.onApprovedLeave).length,pendingLeave:count(pending),oldestPendingLeaveAt:pending[0]?.oldest||null,pendingHolidays:count(pendingHolidays),members});
  }));

  // Manager: per-employee, per-day evidence for the team heatmap (max 62 days).
  app.get('/api/team/days',auth,manager,wrap(async(req,res)=>{
    const me=await linked(req.user),w=windowOf(req.query,62*24),timeZone=zoneOf(req.query.timeZone),fromDate=validDate(req.query.fromDate),toDate=validDate(req.query.toDate);
    const team=await db.query('SELECT e.id,e.display_name,e.employee_number FROM reporting_lines r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.company_id=? AND r.manager_employee_id=? AND e.status=? ORDER BY e.display_name',[req.user.company_id,me,'Active']);
    const punches=await db.query('SELECT p.id,p.employee_id,p.occurred_at,p.direction FROM punches p JOIN reporting_lines r ON r.employee_id=p.employee_id AND r.company_id=p.company_id WHERE p.company_id=? AND r.manager_employee_id=? AND p.occurred_at>=? AND p.occurred_at<? ORDER BY p.occurred_at LIMIT 50000',[req.user.company_id,me,w.from,w.to]);
    const leave=await db.query('SELECT l.employee_id,l.start_date,l.end_date,l.status FROM leave_requests l JOIN reporting_lines r ON r.employee_id=l.employee_id AND r.company_id=l.company_id WHERE l.company_id=? AND r.manager_employee_id=? AND l.status IN (?,?) AND l.start_date<=? AND l.end_date>=?',[req.user.company_id,me,'Approved','Pending',toDate,fromDate]);
    res.json({...w,timeZone,team,days:bucketDays(punches,timeZone),leave});
  }));

  // Administrator: organization-wide operations aggregates.
  app.get('/api/dashboard/operations',auth,can('people.read','attendance.read','leave.read'),wrap(async(req,res)=>{
    const w=windowOf(req.query,48),date=validDate(req.query.date),c=req.user.company_id;
    const q=(text,args=[])=>db.query(text,[c,...args]);
    const [status,accounts,noManager,punchCount,distinctPunched,sources,lastPunch,devices,creds,mapped,deviceEvents,lastDevice,pending,pendingHol,onLeave,calendar,holidays,balances,windowPunches,deviceLog,leaveTypes]=await Promise.all([
      q('SELECT status,COUNT(*) AS count FROM employees WHERE company_id=? GROUP BY status'),
      q('SELECT COUNT(*) AS count FROM employee_accounts a JOIN employees e ON e.id=a.employee_id WHERE a.company_id=? AND e.status=?',['Active']),
      q('SELECT COUNT(*) AS count FROM employees e WHERE e.company_id=? AND e.status=? AND NOT EXISTS (SELECT 1 FROM reporting_lines r WHERE r.employee_id=e.id)',['Active']),
      q('SELECT COUNT(*) AS count FROM punches WHERE company_id=? AND occurred_at>=? AND occurred_at<?',[w.from,w.to]),
      q('SELECT COUNT(DISTINCT employee_id) AS count FROM punches WHERE company_id=? AND occurred_at>=? AND occurred_at<?',[w.from,w.to]),
      q('SELECT source,COUNT(*) AS count FROM punches WHERE company_id=? AND occurred_at>=? AND occurred_at<? GROUP BY source',[w.from,w.to]),
      q('SELECT MAX(occurred_at) AS latest FROM punches WHERE company_id=?'),
      q('SELECT COUNT(*) AS count FROM devices WHERE company_id=?'),
      q('SELECT COUNT(*) AS count FROM device_credentials WHERE company_id=?'),
      q('SELECT COUNT(DISTINCT device_id) AS count FROM device_employee_mappings WHERE company_id=?'),
      q('SELECT COUNT(*) AS count FROM device_events WHERE company_id=? AND occurred_at>=? AND occurred_at<?',[w.from,w.to]),
      q('SELECT MAX(created_at) AS latest FROM punches WHERE company_id=? AND source=?',['Device']),
      q('SELECT COUNT(*) AS count,MIN(submitted_at) AS oldest FROM leave_requests WHERE company_id=? AND status=?',['Pending']),
      q('SELECT COUNT(*) AS count FROM holiday_requests WHERE company_id=? AND status=?',['Pending']),
      q('SELECT COUNT(DISTINCT employee_id) AS count FROM leave_requests WHERE company_id=? AND status=? AND start_date<=? AND end_date>=?',['Approved',date,date]),
      q('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?'),
      q('SELECT holiday_date,name FROM leave_holidays WHERE company_id=? AND holiday_date>=? ORDER BY holiday_date LIMIT 5',[date]),
      q('SELECT COUNT(DISTINCT employee_id) AS count FROM leave_ledger WHERE company_id=?'),
      q('SELECT id,employee_id,occurred_at,direction FROM punches WHERE company_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at LIMIT 50000',[w.from,w.to]),
      q("SELECT (SELECT COUNT(*) FROM device_event_log WHERE company_id=? AND status='unmapped') AS held,(SELECT COUNT(*) FROM device_event_log WHERE company_id=? AND status='rejected' AND received_at>=? AND received_at<?) AS rejected,(SELECT COALESCE(SUM(duplicate_count),0) FROM device_event_log WHERE company_id=? AND last_seen_at>=? AND last_seen_at<?) AS duplicates,(SELECT COALESCE(SUM(conflict_count),0) FROM device_event_log WHERE company_id=? AND last_seen_at>=? AND last_seen_at<?) AS conflicts",[c,c,w.from,w.to,c,w.from,w.to,c,w.from,w.to].slice(1)),
      q("SELECT COUNT(*) AS types,SUM(CASE WHEN accrual<>'none' THEN 1 ELSE 0 END) AS accruing,(SELECT MAX(period) FROM leave_ledger WHERE company_id=? AND entry_type='accrual') AS last_accrual FROM leave_types WHERE company_id=? AND status='Active'",[c])
    ]);
    const statusCounts=Object.fromEntries(status.map(r=>[r.status,Number(r.count)]));
    const states=[...groupByEmployee(windowPunches).values()].map(dayState);
    res.json({...w,date,
      people:{active:statusCounts.Active||0,byStatus:statusCounts,withAccount:count(accounts),withoutReportingManager:count(noManager)},
      attendance:{punches:count(punchCount),employeesWithPunch:count(distinctPunched),currentlyIn:states.filter(s=>s.currentlyIn).length,evidenceExceptions:states.filter(s=>s.exceptions.some(x=>x!=='Missing OUT punch')).length,bySource:Object.fromEntries(sources.map(r=>[r.source,Number(r.count)])),lastPunchAt:lastPunch[0]?.latest||null,shiftPolicyConfigured:false},
      devices:!req.user.permissions.includes('devices.manage')?null:{registered:count(devices),withCredential:count(creds),withMappings:count(mapped),eventsInWindow:count(deviceEvents),lastEventReceivedAt:lastDevice[0]?.latest||null,online:null,offline:null,heldEvents:Number(deviceLog[0].held),rejectedEvents:Number(deviceLog[0].rejected),duplicateEvents:Number(deviceLog[0].duplicates),conflictingEvents:Number(deviceLog[0].conflicts)},
      leave:{pendingRequests:count(pending),oldestPendingAt:pending[0]?.oldest||null,pendingHolidayRequests:count(pendingHol),onLeaveToday:count(onLeave),calendarConfigured:calendar.length>0,upcomingHolidays:holidays,trackedBalances:count(balances),leaveTypes:Number(leaveTypes[0].types||0),accruingTypes:Number(leaveTypes[0].accruing||0),lastAccrualPeriod:leaveTypes[0].last_accrual||null},features:req.features,
      payroll:{enabled:false},closing:{available:false}
    });
  }));

  // Administrator: application health. Only facts the process can actually observe are reported.
  app.get('/api/system/health',auth,can('system.read'),wrap(async(req,res)=>{
    const t0=performance.now();let dbOk=true,dbError=null;
    try{await db.query('SELECT 1 AS ok')}catch(e){dbOk=false;dbError='Database query failed.'}
    const latencyMs=Math.round((performance.now()-t0)*10)/10,c=req.user.company_id,now=new Date().toISOString(),since=new Date(Date.now()-86400000).toISOString();
    const [sessions,admins,audit24,migrations]=dbOk?await Promise.all([
      db.query('SELECT COUNT(*) AS count FROM sessions s JOIN users u ON u.id=s.user_id WHERE u.company_id=? AND s.expires_at>?',[c,now]),
      db.query('SELECT COUNT(*) AS count FROM users WHERE company_id=? AND role=?',[c,'admin']),
      db.query('SELECT COUNT(*) AS count FROM audit_events WHERE company_id=? AND occurred_at>=?',[c,since]),
      db.query('SELECT version,name,applied_at FROM schema_migrations ORDER BY version')
    ]):[[],[],[],[]];
    res.json({checkedAt:now,application:{name:'InAttend',version,startedAt,uptimeSeconds:Math.round(process.uptime()),node:process.version,environment:process.env.NODE_ENV||'development'},
      database:{provider:db.provider,reachable:dbOk,error:dbError,latencyMs,schemaVersion:db.schemaVersion??null,migrations},
      security:{activeSessions:count(sessions),administrators:count(admins),auditEvents24h:count(audit24),setupKeyPresent:Boolean(req.app.locals.setupKeyPresent),mfa:'not-implemented',sso:'not-implemented'},
      backup:{configured:false,lastVerifiedRestore:null},jobs:{scheduler:'not-implemented'},gateway:{monitoring:'not-implemented'}});
  }));
}
