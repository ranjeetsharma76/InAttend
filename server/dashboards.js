import {salaryModuleEnabled} from './company-settings.js';
import {auditSource,partPrefix} from './modules/payroll/overrideAudit.js';
import {requestScopedDb} from './db-scoped-view.js';
import {employeeWeeklyOffByDate} from './modules/onboarding/siteWeeklyOff.js';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { summarizePunches } from './domain/attendance.js';
import { getLifecycleOverviewMetrics } from './lifecycle-compliance.js';
import { computeHardwareHealthSnapshot, loadAlertSchedulerConfig } from './analytics-alerts.js';
import { readSafeDatabaseDetails } from './system-db-details.js';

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

export function registerDashboards(app,{db,auth,can,wrap,audit}) {
  const linked=async user=>{const rows=await requestScopedDb(db,user).query('SELECT e.id FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?',[user.id,user.company_id,'Active']);if(!rows.length)throw fail('No active employee is linked to this account.',403);return rows[0].id};
  const manager=(req,res,next)=>req.user.roles.includes('manager')?next():res.status(403).json({error:'Manager access required.'});

  // Employee: today's punch state from evidence only.
  app.get('/api/self/today',auth,wrap(async(req,res)=>{
    const employeeId=await linked(req.user),w=windowOf(req.query,48);
    const punches=await requestScopedDb(db,req.user).query('SELECT id,occurred_at,direction,source,work_mode FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id LIMIT 500',[req.user.company_id,employeeId,w.from,w.to]);
    res.json({...w,...dayState(punches),punches,note:'Evidence only. Shift, grace and attendance policy are not applied.'});
  }));
  // Employee: per-day evidence summary for a calendar range (max 62 days), bucketed in the caller's time zone.
  app.get('/api/self/days',auth,wrap(async(req,res)=>{
    const employeeId=await linked(req.user),w=windowOf(req.query,62*24),timeZone=zoneOf(req.query.timeZone);
    const punches=await requestScopedDb(db,req.user).query('SELECT id,employee_id,occurred_at,direction FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id LIMIT 5000',[req.user.company_id,employeeId,w.from,w.to]);
    res.json({...w,timeZone,days:bucketDays(punches,timeZone).map(({employee_id,...d})=>d)});
  }));
  // Employee: company calendar plus own approved leave and approved optional holidays.
  app.get('/api/self/calendar',auth,wrap(async(req,res)=>{
    const employeeId=await linked(req.user),from=validDate(req.query.from),to=validDate(req.query.to);
    if(to<from)throw fail('Invalid date range.',400);
    const [cal,holidays,optional,leave,workModes]=await Promise.all([
      requestScopedDb(db,req.user).query('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?',[req.user.company_id]),
      requestScopedDb(db,req.user).query('SELECT holiday_date,name FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=? ORDER BY holiday_date',[req.user.company_id,from,to]),
      requestScopedDb(db,req.user).query('SELECT h.holiday_date,h.name FROM optional_holidays h JOIN holiday_requests r ON r.holiday_id=h.id AND r.company_id=h.company_id WHERE r.company_id=? AND r.employee_id=? AND r.status=? AND h.holiday_date>=? AND h.holiday_date<=?',[req.user.company_id,employeeId,'Approved',from,to]),
      requestScopedDb(db,req.user).query('SELECT l.start_date,l.end_date,l.status,l.leave_days,l.reason,t.name AS leave_type FROM leave_requests l LEFT JOIN leave_types t ON t.id=l.leave_type_id AND t.company_id=l.company_id WHERE l.company_id=? AND l.employee_id=? AND l.status IN (?,?) AND l.start_date<=? AND l.end_date>=?',[req.user.company_id,employeeId,'Approved','Pending',to,from]),
      requestScopedDb(db,req.user).query('SELECT id,mode,start_date,end_date,status,location_note,reason FROM work_mode_requests WHERE company_id=? AND employee_id=? AND status IN (?,?) AND start_date<=? AND end_date>=?',[req.user.company_id,employeeId,'Approved','Pending',to,from])
    ]);
    const weeklyOffByDate=await employeeWeeklyOffByDate(requestScopedDb(db,req.user).query,req.user.company_id,employeeId,from,to);
    res.json({weeklyOffByDate,weeklyOffDays:cal.length?JSON.parse(cal[0].weekly_off_days):null,holidays,optionalHolidays:optional,leave,workModes});
  }));
  // Upcoming company holidays (non-sensitive) for any signed-in user.
  app.get('/api/self/upcoming-holidays',auth,wrap(async(req,res)=>{
    const from=validDate(req.query.from);
    res.json(await requestScopedDb(db,req.user).query('SELECT holiday_date,name FROM leave_holidays WHERE company_id=? AND holiday_date>=? ORDER BY holiday_date LIMIT 5',[req.user.company_id,from]));
  }));

  // Manager: direct reports' status for a window, plus pending decisions.
  app.get('/api/team/overview',auth,manager,wrap(async(req,res)=>{
    const me=await linked(req.user),w=windowOf(req.query,48),date=validDate(req.query.date);
    const team=await requestScopedDb(db,req.user).query('SELECT e.id,e.display_name,e.employee_number FROM reporting_lines r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.company_id=? AND r.manager_employee_id=? AND e.status=? ORDER BY e.display_name',[req.user.company_id,me,'Active']);
    const punches=await requestScopedDb(db,req.user).query('SELECT p.id,p.employee_id,p.occurred_at,p.direction FROM punches p JOIN reporting_lines r ON r.employee_id=p.employee_id AND r.company_id=p.company_id WHERE p.company_id=? AND r.manager_employee_id=? AND p.occurred_at>=? AND p.occurred_at<? ORDER BY p.occurred_at LIMIT 20000',[req.user.company_id,me,w.from,w.to]);
    const onLeave=await requestScopedDb(db,req.user).query('SELECT l.employee_id FROM leave_requests l JOIN reporting_lines r ON r.employee_id=l.employee_id AND r.company_id=l.company_id WHERE l.company_id=? AND r.manager_employee_id=? AND l.status=? AND l.start_date<=? AND l.end_date>=?',[req.user.company_id,me,'Approved',date,date]);
    const pending=await requestScopedDb(db,req.user).query('SELECT COUNT(*) AS count,MIN(l.submitted_at) AS oldest FROM leave_requests l JOIN reporting_lines r ON r.employee_id=l.employee_id AND r.company_id=l.company_id WHERE l.company_id=? AND r.manager_employee_id=? AND l.status=?',[req.user.company_id,me,'Pending']);
    const pendingHolidays=await requestScopedDb(db,req.user).query('SELECT COUNT(*) AS count FROM holiday_requests h JOIN reporting_lines r ON r.employee_id=h.employee_id AND r.company_id=h.company_id WHERE h.company_id=? AND r.manager_employee_id=? AND h.status=?',[req.user.company_id,me,'Pending']);
    const byEmployee=groupByEmployee(punches),leaveSet=new Set(onLeave.map(x=>x.employee_id));
    const members=team.map(e=>({...e,onApprovedLeave:leaveSet.has(e.id),...dayState(byEmployee.get(e.id)||[])}));
    res.json({...w,date,teamSize:team.length,withPunch:members.filter(m=>m.punchCount>0).length,currentlyIn:members.filter(m=>m.currentlyIn).length,onApprovedLeave:members.filter(m=>m.onApprovedLeave).length,noPunchNoLeave:members.filter(m=>!m.punchCount&&!m.onApprovedLeave).length,pendingLeave:count(pending),oldestPendingLeaveAt:pending[0]?.oldest||null,pendingHolidays:count(pendingHolidays),members});
  }));

  // Manager: per-employee, per-day evidence for the team heatmap (max 62 days).
  app.get('/api/team/days',auth,manager,wrap(async(req,res)=>{
    const me=await linked(req.user),w=windowOf(req.query,62*24),timeZone=zoneOf(req.query.timeZone),fromDate=validDate(req.query.fromDate),toDate=validDate(req.query.toDate);
    const team=await requestScopedDb(db,req.user).query('SELECT e.id,e.display_name,e.employee_number FROM reporting_lines r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.company_id=? AND r.manager_employee_id=? AND e.status=? ORDER BY e.display_name',[req.user.company_id,me,'Active']);
    const punches=await requestScopedDb(db,req.user).query('SELECT p.id,p.employee_id,p.occurred_at,p.direction FROM punches p JOIN reporting_lines r ON r.employee_id=p.employee_id AND r.company_id=p.company_id WHERE p.company_id=? AND r.manager_employee_id=? AND p.occurred_at>=? AND p.occurred_at<? ORDER BY p.occurred_at LIMIT 50000',[req.user.company_id,me,w.from,w.to]);
    const leave=await requestScopedDb(db,req.user).query('SELECT l.employee_id,l.start_date,l.end_date,l.status FROM leave_requests l JOIN reporting_lines r ON r.employee_id=l.employee_id AND r.company_id=l.company_id WHERE l.company_id=? AND r.manager_employee_id=? AND l.status IN (?,?) AND l.start_date<=? AND l.end_date>=?',[req.user.company_id,me,'Approved','Pending',toDate,fromDate]);
    res.json({...w,timeZone,team,days:bucketDays(punches,timeZone),leave});
  }));

  // Administrator: organization-wide operations aggregates.
  app.get('/api/dashboard/operations',auth,can('people.read','attendance.read','leave.read'),wrap(async(req,res)=>{
    const w=windowOf(req.query,48),date=validDate(req.query.date),c=req.user.company_id;
    const [status,accounts,noManager,punchCount,distinctPunched,sources,lastPunch,devices,creds,mapped,deviceEvents,lastDevice,pending,pendingHol,onLeave,calendar,holidays,balances,windowPunches,deviceLog,leaveTypes]=await db.scopedTransaction(req.user,async scopedQ=>{
      const q=(text,args=[])=>scopedQ(text,[c,...args]);return [
      await q('SELECT status,COUNT(*) AS count FROM employees WHERE company_id=? GROUP BY status'),
      await q('SELECT COUNT(*) AS count FROM employee_accounts a JOIN employees e ON e.id=a.employee_id WHERE a.company_id=? AND e.status=?',['Active']),
      await q('SELECT COUNT(*) AS count FROM employees e WHERE e.company_id=? AND e.status=? AND NOT EXISTS (SELECT 1 FROM reporting_lines r WHERE r.employee_id=e.id)',['Active']),
      await q('SELECT COUNT(*) AS count FROM punches WHERE company_id=? AND occurred_at>=? AND occurred_at<?',[w.from,w.to]),
      await q('SELECT COUNT(DISTINCT employee_id) AS count FROM punches WHERE company_id=? AND occurred_at>=? AND occurred_at<?',[w.from,w.to]),
      await q('SELECT source,COUNT(*) AS count FROM punches WHERE company_id=? AND occurred_at>=? AND occurred_at<? GROUP BY source',[w.from,w.to]),
      await q('SELECT MAX(occurred_at) AS latest FROM punches WHERE company_id=?'),
      await q('SELECT COUNT(*) AS count FROM devices WHERE company_id=?'),
      await q("SELECT COUNT(*) AS count FROM device_credentials WHERE company_id=? AND token_hash NOT LIKE 'revoked:%'"),
      await q('SELECT COUNT(DISTINCT device_id) AS count FROM device_employee_mappings WHERE company_id=?'),
      await q('SELECT COUNT(*) AS count FROM device_events WHERE company_id=? AND occurred_at>=? AND occurred_at<?',[w.from,w.to]),
      await q('SELECT MAX(created_at) AS latest FROM punches WHERE company_id=? AND source=?',['Device']),
      await q('SELECT COUNT(*) AS count,MIN(submitted_at) AS oldest FROM leave_requests WHERE company_id=? AND status=?',['Pending']),
      await q('SELECT COUNT(*) AS count FROM holiday_requests WHERE company_id=? AND status=?',['Pending']),
      await q('SELECT COUNT(DISTINCT employee_id) AS count FROM leave_requests WHERE company_id=? AND status=? AND start_date<=? AND end_date>=?',['Approved',date,date]),
      await q('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?'),
      await q('SELECT holiday_date,name FROM leave_holidays WHERE company_id=? AND holiday_date>=? ORDER BY holiday_date LIMIT 5',[date]),
      await q('SELECT COUNT(DISTINCT employee_id) AS count FROM leave_ledger WHERE company_id=?'),
      await q('SELECT id,employee_id,occurred_at,direction FROM punches WHERE company_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at LIMIT 50000',[w.from,w.to]),
      await q("SELECT (SELECT COUNT(*) FROM device_event_log WHERE company_id=? AND status='unmapped') AS held,(SELECT COUNT(*) FROM device_event_log WHERE company_id=? AND status='rejected' AND received_at>=? AND received_at<?) AS rejected,(SELECT COALESCE(SUM(duplicate_count),0) FROM device_event_log WHERE company_id=? AND last_seen_at>=? AND last_seen_at<?) AS duplicates,(SELECT COALESCE(SUM(conflict_count),0) FROM device_event_log WHERE company_id=? AND last_seen_at>=? AND last_seen_at<?) AS conflicts",[c,c,w.from,w.to,c,w.from,w.to,c,w.from,w.to].slice(1)),
      await q("SELECT COUNT(*) AS types,SUM(CASE WHEN accrual<>'none' THEN 1 ELSE 0 END) AS accruing,(SELECT MAX(period) FROM leave_ledger WHERE company_id=? AND entry_type='accrual') AS last_accrual FROM leave_types WHERE company_id=? AND status='Active'",[c])
    ];});
    const [lifecycle, hw] = await Promise.all([
      getLifecycleOverviewMetrics(requestScopedDb(db,req.user).query, c),
      req.user.permissions.includes('devices.manage')
        ? loadAlertSchedulerConfig(requestScopedDb(db,req.user), c).then(cfg => computeHardwareHealthSnapshot(requestScopedDb(db,req.user), c, {
            deviceOfflineMinutes: cfg.deviceOfflineMinutes,
            kioskOfflineMinutes: cfg.kioskOfflineMinutes,
          }))
        : Promise.resolve(null),
    ]);
    const statusCounts=Object.fromEntries(status.map(r=>[r.status,Number(r.count)]));
    const states=[...groupByEmployee(windowPunches).values()].map(dayState);
    res.json({...w,date,
      people:{active:statusCounts.Active||0,byStatus:statusCounts,withAccount:count(accounts),withoutReportingManager:count(noManager)},
      attendance:{punches:count(punchCount),employeesWithPunch:count(distinctPunched),currentlyIn:states.filter(s=>s.currentlyIn).length,evidenceExceptions:states.filter(s=>s.exceptions.some(x=>x!=='Missing OUT punch')).length,bySource:Object.fromEntries(sources.map(r=>[r.source,Number(r.count)])),lastPunchAt:lastPunch[0]?.latest||null,shiftPolicyConfigured:false},
      devices:!req.user.permissions.includes('devices.manage')?null:{registered:count(devices),withCredential:count(creds),withMappings:count(mapped),eventsInWindow:count(deviceEvents),lastEventReceivedAt:lastDevice[0]?.latest||null,online:count(devices)?(hw?.devicesOnline??0):null,offline:count(devices)?(hw?.devicesOffline??0):null,kiosksOnline:hw?.kiosksOnline??0,kiosksOffline:hw?.kiosksOffline??0,heldEvents:Number(deviceLog[0].held),rejectedEvents:Number(deviceLog[0].rejected),duplicateEvents:Number(deviceLog[0].duplicates),conflictingEvents:Number(deviceLog[0].conflicts)},
      leave:{pendingRequests:count(pending),oldestPendingAt:pending[0]?.oldest||null,pendingHolidayRequests:count(pendingHol),onLeaveToday:count(onLeave),calendarConfigured:calendar.length>0,upcomingHolidays:holidays,trackedBalances:count(balances),leaveTypes:Number(leaveTypes[0].types||0),accruingTypes:Number(leaveTypes[0].accruing||0),lastAccrualPeriod:leaveTypes[0].last_accrual||null},features:req.features,
      lifecycle,
      payroll:{enabled:false},closing:{available:false}
    });
  }));

  // Administrator: application health. Only facts the process can actually observe are reported.
  app.get('/api/system/health',auth,can('system.read'),wrap(async(req,res)=>{
    const t0=performance.now();let dbOk=true,dbError=null;
    try{await requestScopedDb(db,req.user).query('SELECT 1 AS ok')}catch(e){dbOk=false;dbError='Database query failed.'}
    const latencyMs=Math.round((performance.now()-t0)*10)/10,c=req.user.company_id,now=new Date().toISOString(),since=new Date(Date.now()-86400000).toISOString();
    const [sessions,expiredSessions,admins,audit24,migrations,mfaUsers,secPolicy,ipRules,walRows,lastBackup,devCount,heldCount,hwSnap]=dbOk?await Promise.all([
      requestScopedDb(db,req.user).query('SELECT COUNT(*) AS count FROM sessions s JOIN users u ON u.id=s.user_id WHERE u.company_id=? AND s.expires_at>?',[c,now]),
      requestScopedDb(db,req.user).query('SELECT COUNT(*) AS count FROM sessions s JOIN users u ON u.id=s.user_id WHERE u.company_id=? AND s.expires_at<=?',[c,now]),
      requestScopedDb(db,req.user).query('SELECT COUNT(*) AS count FROM users WHERE company_id=? AND role=?',[c,'admin']),
      requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS count FROM audit_events WHERE company_id=? AND occurred_at>=? AND action NOT LIKE '${partPrefix}%'`,[c,since]),
      requestScopedDb(db,req.user).query('SELECT version,name,applied_at FROM schema_migrations ORDER BY version'),
      requestScopedDb(db,req.user).query('SELECT COUNT(*) AS count FROM user_mfa m JOIN users u ON u.id=m.user_id WHERE u.company_id=? AND m.enabled=1',[c]).catch(()=>[{count:0}]),
      requestScopedDb(db,req.user).query('SELECT require_admin_mfa FROM company_security_policies WHERE company_id=?',[c]).catch(()=>[]),
      requestScopedDb(db,req.user).query("SELECT COUNT(*) AS count FROM company_ip_allowlist WHERE company_id=? AND status='Active'",[c]).catch(()=>[{count:0}]),
      db.provider==='sqlite'?requestScopedDb(db,req.user).query('PRAGMA journal_mode').catch(()=>[]):Promise.resolve([]),
      requestScopedDb(db,req.user).query("SELECT occurred_at FROM audit_events WHERE company_id=? AND action='system.backup_downloaded' ORDER BY occurred_at DESC LIMIT 1",[c]).catch(()=>[]),
      req.user.permissions.includes('devices.manage')?requestScopedDb(db,req.user).query('SELECT COUNT(*) AS count FROM devices WHERE company_id=?',[c]).catch(()=>[{count:0}]):Promise.resolve([{count:0}]),
      req.user.permissions.includes('devices.manage')?requestScopedDb(db,req.user).query("SELECT COUNT(*) AS count FROM device_event_log WHERE company_id=? AND status IN ('unmapped','rejected')",[c]).catch(()=>[{count:0}]):Promise.resolve([{count:0}]),
      (req.user.permissions.includes('devices.manage')||req.user.permissions.includes('kiosk.manage'))
        ?loadAlertSchedulerConfig(requestScopedDb(db,req.user),c).then(cfg=>computeHardwareHealthSnapshot(requestScopedDb(db,req.user),c,{deviceOfflineMinutes:cfg.deviceOfflineMinutes,kioskOfflineMinutes:cfg.kioskOfflineMinutes})).catch(()=>null)
        :Promise.resolve(null),
    ]):[[],[],[],[],[],[],[],[],[],[],[],[],null];
    const walMode=db.provider==='sqlite'?String(walRows[0]?.journal_mode||'').toLowerCase()==='wal':null;
    const backupSupported=db.provider==='sqlite'&&Boolean(db.backupTo)&&db.sqlitePath!==':memory:';
    const hardware=(req.user.permissions.includes('devices.manage')||req.user.permissions.includes('kiosk.manage'))?{
      devicesRegistered:count(devCount),
      devicesOnline:hwSnap?.devicesOnline??0,
      devicesOffline:hwSnap?.devicesOffline??0,
      kiosksOnline:hwSnap?.kiosksOnline??0,
      kiosksOffline:hwSnap?.kiosksOffline??0,
      heldEvents:count(heldCount),
    }:null;
    const bkRows=await requestScopedDb(db,req.user).query('SELECT * FROM backup_schedules WHERE company_id=?',[c]).catch(()=>[]);
    const bk=bkRows[0]||null;
    const databaseDetails=await readSafeDatabaseDetails(db,requestScopedDb(db,req.user).query).catch(()=>null);
    res.json({checkedAt:now,application:{name:'InAttend',version,startedAt,uptimeSeconds:Math.round(process.uptime()),node:process.version,environment:process.env.NODE_ENV||'development'},
      database:{provider:db.provider,supportedProviders:['sqlite','postgres','mssql','mysql'],reachable:dbOk,error:dbError,latencyMs,walMode,schemaVersion:db.schemaVersion??null,migrations},
      databaseDetails,
      security:{activeSessions:count(sessions),expiredSessions:count(expiredSessions),administrators:count(admins),auditEvents24h:count(audit24),setupKeyPresent:Boolean(req.app.locals.setupKeyPresent),mfa:'enabled',mfaEnforced:Boolean(secPolicy[0]?.require_admin_mfa),enrolledMfaUsers:count(mfaUsers),ipAllowlistRules:count(ipRules),sso:'not-implemented'},
      hardware,
      backup:{configured:Boolean(bk?.enabled)||backupSupported,supported:backupSupported,cadence:bk?.cadence||'daily',retentionDays:Number(bk?.retention_days||30),lastBackupAt:lastBackup[0]?.occurred_at||bk?.last_run_at||null,lastVerifiedRestore:bk?.last_verified_restore_at||null,lastChecksum:bk?.last_checksum||null},jobs:{scheduler:'manual-and-webhook'},gateway:{monitoring:'heartbeat'}});
  }));

  // Live read-only database connection & latency diagnostic (no secrets exposed).
  app.post('/api/system/database/test',auth,can('system.read'),wrap(async(req,res)=>{
    const t0=performance.now();
    await requestScopedDb(db,req.user).query('SELECT 1 AS ok');
    const latencyMs=Math.round((performance.now()-t0)*10)/10;
    const rows=await requestScopedDb(db,req.user).query('SELECT COUNT(*) AS n FROM schema_migrations').catch(()=>[{n:null}]);
    res.json({ok:true,provider:db.provider,latencyMs,schemaVersion:db.schemaVersion??null,migrationCount:rows[0]?.n===null?null:Number(rows[0]?.n||0),checkedAt:new Date().toISOString()});
  }));

  // System Administrator maintenance: prune expired sessions for the active company and record an audit event.
  app.post('/api/system/maintenance/prune-sessions',auth,can('system.read'),can('access.admins'),wrap(async(req,res)=>{
    const now=new Date().toISOString(),c=req.user.company_id;
    let pruned=0;
    await requestScopedDb(db,req.user).transaction(async q=>{
      const cnt=await q('SELECT COUNT(*) AS count FROM sessions s JOIN users u ON u.id=s.user_id WHERE u.company_id=? AND s.expires_at<=?',[c,now]);
      pruned=count(cnt);
      if(pruned>0){
        if(db.singleIdentityRouting){const result=await q('EXEC dbo.inattend_single_identity_prune_sessions ?, ?',[c,now]);if(result.length!==1||!Number.isSafeInteger(Number(result[0].pruned)))throw new Error('Invalid session cleanup result.');pruned=Number(result[0].pruned)}
        else if(db.provider==='mssql')await q('EXEC dbo.inattend_prune_expired_sessions ?, ?',[now,c]);
        else await q('DELETE FROM sessions WHERE expires_at<=? AND user_id IN (SELECT id FROM users WHERE company_id=?)',[now,c]);
      }
      if(typeof audit==='function'){
        await audit(q,req.user,'system.sessions_pruned',`pruned:${pruned}`);
      }
    });
    res.json({pruned,checkedAt:now});
  }));

  // System Administrator maintenance: download a consistent SQLite database snapshot (VACUUM INTO) with full audit logging.
  app.get('/api/system/maintenance/backup',auth,can('system.read'),can('access.admins'),wrap(async(req,res)=>{
    if(db.provider!=='sqlite'||typeof db.backupTo!=='function'||db.sqlitePath===':memory:'){
      throw fail(db.provider==='mssql'?'Direct snapshot download is supported only for file-backed SQLite databases. On SQL Server run scripts\\mssql\\backup-database.ps1 or a SQL Server backup job.':'Direct snapshot download is supported only for file-backed SQLite databases.',400);
    }
    const stamp=new Date().toISOString().slice(0,10);
    const tmpFile=join(tmpdir(),`inattend-snap-${randomUUID()}.sqlite`);
    try{
      await db.backupTo(tmpFile);
      const buf=await readFile(tmpFile);
      if(typeof audit==='function'){
        await audit(requestScopedDb(db,req.user).query,req.user,'system.backup_downloaded',`bytes:${buf.length}`);
      }
      res.set('Content-Type','application/x-sqlite3');
      res.set('Content-Disposition',`attachment; filename="inattend-backup-${stamp}.sqlite"`);
      res.set('Content-Length',String(buf.length));
      res.send(buf);
    }finally{
      await unlink(tmpFile).catch(()=>{});
    }
  }));

  // System / Security Administrator: immutable company-scoped audit trail with search, category & date filters.
  const AUDIT_CATEGORIES={
    security:['role.','auth.','login','logout','password.','user.','admin.','account.','session.','access.'],
    people:['employee.','reporting.','employment.','transfer.','separation.'],
    attendance:['punch.','regularization.','work_mode.','overtime.','shift.','roster.','attendance.'],
    leave:['leave.','holiday.','comp_off.','encashment.','accrual.'],
    payroll:['payroll_run.','payroll.','reconciliation.','seal.','snapshot.','arrears.'],
    devices:['device.'],
    organization:['company.','site.','org.','feature.','settings.']
  };
  app.get('/api/system/audit-events',auth,can('system.read','access.admins'),wrap(async(req,res)=>{
    const querySchema=z.object({
      q:z.string().max(120).optional().default(''),
      category:z.enum(['all','security','people','attendance','leave','payroll','devices','organization']).optional().default('all'),
      from:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')).default(''),
      to:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')).default(''),
      page:z.coerce.number().int().min(1).max(1000).optional().default(1),
      pageSize:z.coerce.number().int().min(10).max(100).optional().default(25)
    });
    const parsed=querySchema.parse(req.query);
    const c=req.user.company_id;
    const auditTable=db.provider==='mssql'?auditSource:'audit_events';
    const where=['a.company_id=?'];
    const params=[c];
    if(parsed.from){where.push('a.occurred_at>=?');params.push(`${validDate(parsed.from)}T00:00:00.000Z`)}
    if(parsed.to){where.push('a.occurred_at<=?');params.push(`${validDate(parsed.to)}T23:59:59.999Z`)}
    if(parsed.category!=='all'){
      const prefixes=AUDIT_CATEGORIES[parsed.category]||[];
      if(prefixes.length){
        where.push(`(${prefixes.map(()=>'LOWER(a.action) LIKE ?').join(' OR ')})`);
        for(const p of prefixes)params.push(`${p}%`);
      }
    }
    if(parsed.q.trim()){
      const like=`%${parsed.q.trim().toLowerCase()}%`;
      where.push('(LOWER(a.action) LIKE ? OR LOWER(a.target_id) LIKE ? OR LOWER(COALESCE(u.display_name,\'\')) LIKE ? OR LOWER(COALESCE(u.username,\'\')) LIKE ?)');
      params.push(like,like,like,like);
    }
    const whereSql=where.join(' AND ');
    const offset=(parsed.page-1)*parsed.pageSize;
    const now=Date.now(),since24=new Date(now-86400000).toISOString(),since7d=new Date(now-7*86400000).toISOString();
    const secPrefixes=AUDIT_CATEGORIES.security;
    const secWhere=`(${secPrefixes.map(()=>'LOWER(action) LIKE ?').join(' OR ')})`;
    const [totalRows,items,c24,c7d,cSec,cActors]=await Promise.all([
      requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS count FROM ${auditTable} a LEFT JOIN users u ON u.id=a.actor_id WHERE ${whereSql}`,params),
      requestScopedDb(db,req.user).query(`SELECT a.id,a.action,a.target_id,a.occurred_at,a.actor_id,COALESCE(u.display_name,'System / Automated') AS actor_name,COALESCE(u.username,'system') AS actor_username FROM ${auditTable} a LEFT JOIN users u ON u.id=a.actor_id WHERE ${whereSql} ORDER BY a.occurred_at DESC,a.id DESC LIMIT ? OFFSET ?`,[...params,parsed.pageSize,offset]),
      requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS count FROM audit_events WHERE company_id=? AND occurred_at>=? AND action NOT LIKE '${partPrefix}%'`,[c,since24]),
      requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS count FROM audit_events WHERE company_id=? AND occurred_at>=? AND action NOT LIKE '${partPrefix}%'`,[c,since7d]),
      requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS count FROM audit_events WHERE company_id=? AND ${secWhere}`,[c,...secPrefixes.map(p=>`${p}%`)]),
      requestScopedDb(db,req.user).query('SELECT COUNT(DISTINCT actor_id) AS count FROM audit_events WHERE company_id=?',[c])
    ]);
    const total=count(totalRows);
    res.json({
      items,
      total,
      page:parsed.page,
      pageSize:parsed.pageSize,
      pages:Math.max(1,Math.ceil(total/parsed.pageSize)),
      summary:{
        total24h:count(c24),
        total7d:count(c7d),
        securityEvents:count(cSec),
        uniqueActors:count(cActors)
      }
    });
  }));

  // Guided first-time / enterprise readiness checklist computed live from company records.
  app.get('/api/dashboard/setup-checklist',auth,can('org.read','people.read','company.configure','system.read'),wrap(async(req,res)=>{
    const c=req.user.company_id;
    const scope=requestScopedDb(db,req.user);
    const modules=req.features.modules;
    const enabled={
      shifts:!!modules.shifts,
      leave:!!modules.leave,
      devices:!!modules.devices,
      payroll:!!modules.payroll && !!modules.period_close && salaryModuleEnabled(req.features)
    };
    const [sites,masters,activeEmps,logins,managers,shifts,rosters,cal,holidays,leaveTypes,devices,creds,payroll]=await Promise.all([
      scope.query("SELECT COUNT(*) AS count FROM sites WHERE company_id=? AND status='Active'",[c]),
      scope.query("SELECT COUNT(*) AS count FROM org_masters WHERE company_id=? AND status='Active'",[c]),
      scope.query("SELECT COUNT(*) AS count FROM employees WHERE company_id=? AND status='Active'",[c]),
      scope.query("SELECT COUNT(*) AS count FROM employee_accounts a JOIN employees e ON e.id=a.employee_id WHERE a.company_id=? AND e.status='Active'",[c]),
      scope.query("SELECT COUNT(*) AS count FROM reporting_lines r JOIN employees e ON e.id=r.employee_id WHERE e.company_id=? AND e.status='Active'",[c]),
      enabled.shifts ? scope.query("SELECT COUNT(*) AS count FROM shift_masters WHERE company_id=? AND status='Active'",[c]) : [],
      enabled.shifts ? scope.query('SELECT COUNT(*) AS count FROM active_shift_rosters WHERE company_id=?',[c]) : [],
      enabled.leave ? scope.query('SELECT COUNT(*) AS count FROM leave_calendars WHERE company_id=?',[c]) : [],
      enabled.leave ? scope.query('SELECT COUNT(*) AS count FROM leave_holidays WHERE company_id=?',[c]) : [],
      enabled.leave ? scope.query("SELECT COUNT(*) AS count FROM leave_types WHERE company_id=? AND status='Active'",[c]) : [],
      enabled.devices ? scope.query('SELECT COUNT(*) AS count FROM devices WHERE company_id=?',[c]) : [],
      enabled.devices ? scope.query("SELECT COUNT(*) AS count FROM device_credentials WHERE company_id=? AND token_hash NOT LIKE 'revoked:%'",[c]) : [],
      enabled.payroll ? scope.query('SELECT COUNT(*) AS count FROM payroll_period_drafts WHERE company_id=?',[c]) : []
    ]);
    const nSites=count(sites),nMasters=count(masters),nEmps=count(activeEmps),nLogins=count(logins),nMgrs=count(managers);
    const nShifts=count(shifts),nRosters=count(rosters),nCal=count(cal),nHol=count(holidays),nTypes=count(leaveTypes);
    const nDev=count(devices),nCred=count(creds),nPay=count(payroll);
    const items=[
      {id:'sites',title:'Operating sites & time zones',detail:`${nSites} active site(s) configured`,done:nSites>0,ws:'hr',page:'organization',params:{section:'sites'}},
      {id:'masters',title:'Departments & designations',detail:`${nMasters} active org master(s)`,done:nMasters>0,ws:'hr',page:'organization',params:{section:'department'}},
      {id:'employees',title:'Active employee directory',detail:`${nEmps} active employee(s)`,done:nEmps>0,ws:'hr',page:'people'},
      {id:'access',title:'Employee logins & reporting lines',detail:`${nLogins}/${nEmps} logins · ${nMgrs} reporting line(s)`,done:nEmps>0&&nLogins>0&&nMgrs>0,ws:'hr',page:'access'},
      {id:'shifts',title:'Shift masters & published rosters',detail:`${nShifts} shift(s) · ${nRosters} roster entry(s)`,done:nShifts>0&&nRosters>0,ws:'ops',page:'shifts'},
      {id:'leave',title:'Leave policies, weekly offs & holidays',detail:`${nTypes} type(s) · ${nHol} holiday(s) · ${nCal?'Weekly offs set':'Weekly offs missing'}`,done:nCal>0&&nTypes>0&&nHol>0,ws:'hr',page:'leave',params:{section:'calendar'}},
      {id:'devices',title:'Biometric terminals & gateway tokens',detail:`${nDev} device(s) · ${nCred} active token(s)`,done:nDev>0&&nCred>0,ws:'system',page:'devices'},
      {id:'payroll',title:'Monthly payroll closing checklist',detail:`${nPay} payroll period(s) initialized`,done:nPay>0,ws:'hr',page:'payroll'}
    ].filter(item=>enabled[item.id]??true);
    const completed=items.filter(i=>i.done).length;
    res.json({completed,total:items.length,percent:Math.round((completed/items.length)*100),items});
  }));
}
