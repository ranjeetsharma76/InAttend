import {requestScopedDb} from './db-scoped-view.js';
import {neutralizeCsvCell as safeCsv} from '../shared/imports/csvUtils.js';
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {previewShift} from './domain/attendance.js';
import {payrollCoverage} from './payroll-coverage.js';
const period=z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export function registerPayrollDrafts(app,{db,auth,can,wrap,audit}){
 app.get('/api/payroll/drafts',auth,can('attendance.read'),wrap(async(req,res)=>res.json(await requestScopedDb(db,req.user).query(req.query.arrearsTarget==='1'
   ? `SELECT d.id,d.period,d.created_at FROM payroll_period_drafts d
      LEFT JOIN payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id
      WHERE d.company_id=? AND COALESCE(r.state,'Open') IN ('Open','Reopened')
      AND NOT EXISTS (SELECT 1 FROM payroll_runs p WHERE p.company_id=d.company_id AND p.period=d.period AND p.status IN ('Approved','Published'))
      ORDER BY d.period DESC`
   : 'SELECT id,period,created_at FROM payroll_period_drafts WHERE company_id=? ORDER BY period DESC',[req.user.company_id]))));
 app.get('/api/payroll/drafts/:id/coverage',auth,can('attendance.read'),wrap(async(req,res)=>{
  if(!['sqlite','mssql'].includes(db.provider))throw Object.assign(new Error('Coverage review requires a verified transaction provider.'),{status:409});
  const result=await requestScopedDb(db,req.user).transaction(async q=>{const rows=await q('SELECT period FROM payroll_period_drafts WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!rows.length)throw Object.assign(new Error('Draft not found.'),{status:404});return payrollCoverage(q,req.user.company_id,rows[0].period)});res.json(result);
 }));
 app.get('/api/payroll/drafts/:id/snapshots',auth,can('attendance.read'),wrap(async(req,res)=>{
  const rows=await requestScopedDb(db,req.user).query('SELECT id,created_at,sha256 FROM payroll_evidence_snapshots WHERE company_id=? AND draft_id=? ORDER BY created_at DESC,id DESC',[req.user.company_id,req.params.id]);res.json(rows);
 }));
 app.post('/api/payroll/drafts/:id/snapshots',auth,can('attendance.write'),wrap(async(req,res)=>{
  if(!['sqlite','mssql'].includes(db.provider))throw Object.assign(new Error('Evidence snapshots require a verified transaction provider.'),{status:409});
  const id=randomUUID(),company=req.user.company_id,createdAt=new Date().toISOString();let hash;
  await requestScopedDb(db,req.user).transaction(async q=>{
   const drafts=await q('SELECT id,period FROM payroll_period_drafts WHERE id=? AND company_id=?',[req.params.id,company]);if(!drafts.length)throw Object.assign(new Error('Draft not found.'),{status:404});
   const p=drafts[0].period,start=p+'-01',next=new Date(Date.UTC(Number(p.slice(0,4)),Number(p.slice(5,7)),1)).toISOString().slice(0,10);
   const rosters=await q('SELECT id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes FROM active_shift_rosters WHERE company_id=? AND shift_date>=? AND shift_date<? ORDER BY employee_id,shift_date,id LIMIT 5001',[company,start,next]);
   if(rosters.length>5000)throw Object.assign(new Error('Too many shifts for one evidence snapshot.'),{status:409});
   const shifts=[];let count=0;
   for(const r of rosters){const punches=await q('SELECT id,occurred_at,direction,source,work_mode FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id LIMIT 101',[company,r.employee_id,r.capture_start,r.capture_end]);if(punches.length>100||((count+=punches.length)>50000))throw Object.assign(new Error('Too many punches for one evidence snapshot.'),{status:409});shifts.push({...r,punches})}
   const payload=JSON.stringify({version:1,kind:'rostered_attendance_evidence',companyId:company,draftId:drafts[0].id,period:p,snapshotId:id,createdAt,limitations:'Evidence for assigned shifts only. Not a payroll calculation, complete attendance record, or closed period.',shifts});
   hash=createHash('sha256').update(payload,'utf8').digest('hex');await q('INSERT INTO payroll_evidence_snapshots(id,company_id,draft_id,created_at,created_by,payload,sha256) VALUES(?,?,?,?,?,?,?)',[id,company,drafts[0].id,createdAt,req.user.id,payload,hash]);await audit(q,req.user,'payroll.evidence_snapshot_created',id);
  });res.status(201).json({id,createdAt,sha256:hash});
 }));
 app.get('/api/payroll/snapshots/:id/export',auth,can('attendance.read'),wrap(async(req,res)=>{
  const rows=await requestScopedDb(db,req.user).query('SELECT payload,sha256 FROM payroll_evidence_snapshots WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!rows.length)throw Object.assign(new Error('Snapshot not found.'),{status:404});
  const row=rows[0];if(createHash('sha256').update(row.payload,'utf8').digest('hex')!==row.sha256)throw Object.assign(new Error('Snapshot integrity verification failed.'),{status:409});
  res.json({sha256:row.sha256,snapshot:JSON.parse(row.payload)});
 }));
 app.get('/api/payroll/snapshots/:id/evidence.csv',auth,can('attendance.read'),wrap(async(req,res)=>{
  const rows=await requestScopedDb(db,req.user).query('SELECT payload,sha256 FROM payroll_evidence_snapshots WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!rows.length)throw Object.assign(new Error('Snapshot not found.'),{status:404});
  const row=rows[0];if(createHash('sha256').update(row.payload,'utf8').digest('hex')!==row.sha256)throw Object.assign(new Error('Snapshot integrity verification failed.'),{status:409});
  const snapshot=JSON.parse(row.payload),cell=safeCsv;
  const output=[['snapshot_id','snapshot_sha256','period','employee_id','shift_date','punch_count','recorded_minutes','evidence_exceptions','limitations']];
  for(const r of snapshot.shifts){const summary=previewShift({shiftStartUtc:r.shift_start,shiftEndUtc:r.shift_end,captureStartUtc:r.capture_start,captureEndUtc:r.capture_end,punches:r.punches});output.push([snapshot.snapshotId,row.sha256,snapshot.period,r.employee_id,r.shift_date,summary.punchCount,summary.workedMinutes,summary.arrivalOutcome==='No IN evidence'?'No IN evidence':summary.exceptions.join('; '),'Rostered evidence only; not payroll-ready'])}
  res.type('text/csv').set('Content-Disposition',`attachment; filename="inattend-evidence-${snapshot.snapshotId}.csv"`).send(output.map(line=>line.map(cell).join(',')).join('\r\n')+'\r\n');
 }));
 app.get('/api/payroll/snapshots/:id/review',auth,can('attendance.read'),wrap(async(req,res)=>{
  const rows=await requestScopedDb(db,req.user).query('SELECT payload,sha256 FROM payroll_evidence_snapshots WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!rows.length)throw Object.assign(new Error('Snapshot not found.'),{status:404});
  const row=rows[0];if(createHash('sha256').update(row.payload,'utf8').digest('hex')!==row.sha256)throw Object.assign(new Error('Snapshot integrity verification failed.'),{status:409});
  const snapshot=JSON.parse(row.payload),shifts=snapshot.shifts.map(r=>{const summary=previewShift({shiftStartUtc:r.shift_start,shiftEndUtc:r.shift_end,captureStartUtc:r.capture_start,captureEndUtc:r.capture_end,punches:r.punches});return {id:r.id,employeeId:r.employee_id,date:r.shift_date,punchCount:summary.punchCount,workedMinutes:summary.workedMinutes,exceptions:summary.exceptions,noIn:summary.arrivalOutcome==='No IN evidence'}});
  res.json({snapshotId:snapshot.snapshotId,period:snapshot.period,shifts,missingIn:shifts.filter(r=>r.noIn).length,exceptions:shifts.filter(r=>r.exceptions.length).length,limitations:'Evidence review only. No leave, holiday, absence or payroll policy is applied.'});
 }));
 // A second person's evidence acknowledgement is auditable, but is not a payroll approval or close.
 app.get('/api/payroll/snapshots/:id/acknowledgements',auth,can('attendance.read'),wrap(async(req,res)=>{
  const company=req.user.company_id,s=await requestScopedDb(db,req.user).query('SELECT id FROM payroll_evidence_snapshots WHERE id=? AND company_id=?',[req.params.id,company]);if(!s.length)throw Object.assign(new Error('Snapshot not found.'),{status:404});
  res.json(await requestScopedDb(db,req.user).query('SELECT r.id,r.created_at,r.note,u.display_name AS reviewer FROM payroll_evidence_reviews r JOIN users u ON u.id=r.reviewer_id WHERE r.company_id=? AND r.snapshot_id=? ORDER BY r.created_at,r.id',[company,req.params.id]));
 }));
 app.post('/api/payroll/snapshots/:id/acknowledgements',auth,can('attendance.write'),wrap(async(req,res)=>{
  const d=z.object({note:z.string().trim().min(1).max(500)}).parse(req.body),company=req.user.company_id,id=randomUUID();
  await requestScopedDb(db,req.user).transaction(async q=>{
   await q('UPDATE companies SET name=name WHERE id=?',[company]);
   const rows=await q('SELECT created_by,payload,sha256 FROM payroll_evidence_snapshots WHERE id=? AND company_id=?',[req.params.id,company]);if(!rows.length)throw Object.assign(new Error('Snapshot not found.'),{status:404});
   const row=rows[0];if(row.created_by===req.user.id)throw Object.assign(new Error('A different attendance administrator must acknowledge this snapshot.'),{status:403});
   if(createHash('sha256').update(row.payload,'utf8').digest('hex')!==row.sha256)throw Object.assign(new Error('Snapshot integrity verification failed.'),{status:409});
   const existing=await q('SELECT id FROM payroll_evidence_reviews WHERE snapshot_id=? AND reviewer_id=?',[req.params.id,req.user.id]);if(existing.length)throw Object.assign(new Error('You have already acknowledged this snapshot.'),{status:409});
   await q('INSERT INTO payroll_evidence_reviews(id,company_id,snapshot_id,reviewer_id,note,created_at) VALUES(?,?,?,?,?,?)',[id,company,req.params.id,req.user.id,d.note,new Date().toISOString()]);await audit(q,req.user,'payroll.evidence_acknowledged',req.params.id);
  });res.status(201).json({id});
 }));
 // Compare a saved capture against the current evidence before a human reviews it.
 // This is not a period lock and cannot establish payroll readiness.
 app.get('/api/payroll/snapshots/:id/drift',auth,can('attendance.read'),wrap(async(req,res)=>{
  if(!['sqlite','mssql'].includes(db.provider))throw Object.assign(new Error('Evidence comparison requires a verified transaction provider.'),{status:409});
  const result=await requestScopedDb(db,req.user).transaction(async q=>{
   const rows=await q('SELECT payload,sha256 FROM payroll_evidence_snapshots WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);
   if(!rows.length)throw Object.assign(new Error('Snapshot not found.'),{status:404});
   const row=rows[0];if(createHash('sha256').update(row.payload,'utf8').digest('hex')!==row.sha256)throw Object.assign(new Error('Snapshot integrity verification failed.'),{status:409});
   const snapshot=JSON.parse(row.payload),p=snapshot.period,start=p+'-01',next=new Date(Date.UTC(Number(p.slice(0,4)),Number(p.slice(5,7)),1)).toISOString().slice(0,10);
   const rosterRows=await q('SELECT id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes FROM active_shift_rosters WHERE company_id=? AND shift_date>=? AND shift_date<? ORDER BY employee_id,shift_date,id LIMIT 5001',[req.user.company_id,start,next]);
   if(rosterRows.length>5000)throw Object.assign(new Error('Too many shifts to compare.'),{status:409});
   const current=[];let count=0;
   for(const r of rosterRows){const punches=await q('SELECT id,occurred_at,direction,source,work_mode FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id LIMIT 101',[req.user.company_id,r.employee_id,r.capture_start,r.capture_end]);if(punches.length>100||((count+=punches.length)>50000))throw Object.assign(new Error('Too many punches to compare.'),{status:409});current.push({...r,punches})}
   const before=new Map(snapshot.shifts.map(r=>[r.id,r])),after=new Map(current.map(r=>[r.id,r]));
   const added=current.filter(r=>!before.has(r.id)).length,removed=snapshot.shifts.filter(r=>!after.has(r.id)).length,changed=current.filter(r=>before.has(r.id)&&JSON.stringify(before.get(r.id))!==JSON.stringify(r)).length;
   return {snapshotId:snapshot.snapshotId,period:p,checkedAt:new Date().toISOString(),added,removed,changed,limitations:'Compares assigned shifts and punches only. It is not a lock or a complete payroll reconciliation.'};
  });res.json(result);
 }));
 app.get('/api/payroll/drafts/:id/readiness',auth,can('attendance.read'),wrap(async(req,res)=>{
  const company=req.user.company_id,rows=await requestScopedDb(db,req.user).query('SELECT id,period FROM payroll_period_drafts WHERE id=? AND company_id=?',[req.params.id,company]);
  if(!rows.length)throw Object.assign(new Error('Draft not found.'),{status:404});
  const p=rows[0].period,start=p+'-01',next=new Date(Date.UTC(Number(p.slice(0,4)),Number(p.slice(5,7)),1)).toISOString().slice(0,10);
  const [rosters,regularizations,leave,held]=await requestScopedDb(db,req.user).transaction(async q => [
   await q('SELECT COUNT(*) AS count,COUNT(DISTINCT employee_id) AS employees FROM active_shift_rosters WHERE company_id=? AND shift_date>=? AND shift_date<?',[company,start,next]),
   await q('SELECT COUNT(*) AS count FROM regularization_requests WHERE company_id=? AND status=? AND occurred_at>=? AND occurred_at<?',[company,'Pending',start+'T00:00:00.000Z',next+'T00:00:00.000Z']),
   await q('SELECT COUNT(*) AS count FROM leave_requests WHERE company_id=? AND status=? AND start_date<? AND end_date>=?',[company,'Pending',next,start]),
   await q("SELECT COUNT(*) AS count FROM device_event_log WHERE company_id=? AND status IN ('unmapped','sealed_hold','rejected')",[company])
  ]);
  res.json({period:p,checkedAt:new Date().toISOString(),assignedShifts:Number(rosters[0].count),employeesWithShifts:Number(rosters[0].employees),pendingRegularizations:Number(regularizations[0].count),pendingLeave:Number(leave[0].count),unresolvedDeviceEvents:Number(held[0].count)});
 }));

 // Surface attendance exceptions (half-day shortfalls, late-mark LOP conversions, and unconfirmed no-shows)
 // so payroll reviewers can batch-confirm fractional or full-day LOP into payroll_confirmed_absences.
 app.get('/api/payroll/drafts/:id/attendance-exceptions',auth,can('attendance.read'),wrap(async(req,res)=>{
  const company=req.user.company_id;
  const drafts=await requestScopedDb(db,req.user).query('SELECT id,period,status FROM payroll_period_drafts WHERE id=? AND company_id=?',[req.params.id,company]);
  if(!drafts.length)throw Object.assign(new Error('Draft not found.'),{status:404});
  const p=drafts[0].period,start=p+'-01',next=new Date(Date.UTC(Number(p.slice(0,4)),Number(p.slice(5,7)),1)).toISOString().slice(0,10);

  const [rosters,leaves,holidays,confirmed,reviews]=await requestScopedDb(db,req.user).transaction(async q => [
   await q(
    `SELECT r.id,r.employee_id,e.employee_number,e.display_name,r.shift_date,r.shift_start,r.shift_end,
            r.capture_start,r.capture_end,r.grace_minutes,m.half_day_minutes,m.name AS shift_name
     FROM active_shift_rosters r
     JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id
     LEFT JOIN shift_masters m ON m.id=r.shift_master_id AND m.company_id=r.company_id
     WHERE r.company_id=? AND r.shift_date>=? AND r.shift_date<?
     ORDER BY e.display_name,r.shift_date`,
    [company,start,next]
   ),
   await q("SELECT employee_id,start_date,end_date FROM leave_requests WHERE company_id=? AND status='Approved' AND start_date<? AND end_date>=?",[company,next,start]),
   await q('SELECT holiday_date FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<?',[company,start,next]),
   await q('SELECT employee_id,absence_date,day_fraction,source_type,reason FROM payroll_confirmed_absences WHERE company_id=? AND absence_date>=? AND absence_date<? AND revoked_at IS NULL',[company,start,next]),
   await q('SELECT roster_id,disposition,reason FROM attendance_reviews WHERE company_id=? ORDER BY created_at DESC',[company]),
  ]);

  const holidaySet=new Set(holidays.map(h=>h.holiday_date));
  const confirmedMap=new Map(confirmed.map(a=>[`${a.employee_id}|${a.absence_date}`,a]));
  const reviewMap=new Map();
  for(const rv of reviews){if(!reviewMap.has(rv.roster_id))reviewMap.set(rv.roster_id,rv)}

  const hasApprovedLeave=(empId,dt)=>leaves.some(l=>l.employee_id===empId&&l.start_date<=dt&&l.end_date>=dt);
  const lateCounts=new Map();
  const exceptions=[];

  for(const r of rosters){
   if(holidaySet.has(r.shift_date)||hasApprovedLeave(r.employee_id,r.shift_date))continue;
   const punches=await requestScopedDb(db,req.user).query('SELECT id,occurred_at,direction FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id',[company,r.employee_id,r.capture_start,r.capture_end]);
   const preview=previewShift({shiftStartUtc:r.shift_start,shiftEndUtc:r.shift_end,captureStartUtc:r.capture_start,captureEndUtc:r.capture_end,punches});
   const scheduledMins=Math.max(60,Math.round((Date.parse(r.shift_end)-Date.parse(r.shift_start))/60000));
   const halfDayThreshold=Number(r.half_day_minutes)>0?Number(r.half_day_minutes):Math.round(scheduledMins*0.5);
   const graceMins=Number(r.grace_minutes||0);
   const key=`${r.employee_id}|${r.shift_date}`;
   const alreadyConfirmed=confirmedMap.get(key)||null;
   const review=reviewMap.get(r.id)||null;

   if(preview.arrivalOutcome==='No IN evidence'){
    exceptions.push({
     rosterId:r.id,employeeId:r.employee_id,employeeNumber:r.employee_number,displayName:r.display_name,
     absenceDate:r.shift_date,shiftName:r.shift_name||'Scheduled shift',
     sourceType:'absent',suggestedDayFraction:1.0,workedMinutes:0,scheduledMinutes:scheduledMins,
     detail:'No punch evidence recorded for rostered shift',
     reviewDisposition:review?.disposition||null,
     alreadyConfirmed:Boolean(alreadyConfirmed),confirmedDayFraction:alreadyConfirmed?Number(alreadyConfirmed.day_fraction??1):null,
    });
    continue;
   }

   if(preview.workedMinutes>0&&preview.workedMinutes<halfDayThreshold){
    exceptions.push({
     rosterId:r.id,employeeId:r.employee_id,employeeNumber:r.employee_number,displayName:r.display_name,
     absenceDate:r.shift_date,shiftName:r.shift_name||'Scheduled shift',
     sourceType:'half_day',suggestedDayFraction:0.5,workedMinutes:preview.workedMinutes,scheduledMinutes:scheduledMins,
     detail:`Worked ${preview.workedMinutes} min (below ${halfDayThreshold} min half-day threshold)`,
     reviewDisposition:review?.disposition||null,
     alreadyConfirmed:Boolean(alreadyConfirmed),confirmedDayFraction:alreadyConfirmed?Number(alreadyConfirmed.day_fraction??1):null,
    });
    continue;
   }

   const firstIn=punches.find(x=>x.direction==='IN');
   if(firstIn){
    const lateMins=Math.floor((Date.parse(firstIn.occurred_at)-Date.parse(r.shift_start))/60000);
    if(lateMins>graceMins){
     const nextLate=(lateCounts.get(r.employee_id)||0)+1;
     lateCounts.set(r.employee_id,nextLate);
     if(nextLate%3===0){
      exceptions.push({
       rosterId:r.id,employeeId:r.employee_id,employeeNumber:r.employee_number,displayName:r.display_name,
       absenceDate:r.shift_date,shiftName:r.shift_name||'Scheduled shift',
       sourceType:'late_lop',suggestedDayFraction:0.5,workedMinutes:preview.workedMinutes,scheduledMinutes:scheduledMins,
       detail:`Late mark #${nextLate} (${lateMins}m late > ${graceMins}m grace) — 3-late half-day LOP rule`,
       reviewDisposition:review?.disposition||null,
       alreadyConfirmed:Boolean(alreadyConfirmed),confirmedDayFraction:alreadyConfirmed?Number(alreadyConfirmed.day_fraction??1):null,
      });
     }
    }
   }
  }

  res.json({
   draftId:drafts[0].id,
   period:p,
   status:drafts[0].status||'Open',
   summary:{
    totalExceptions:exceptions.length,
    unconfirmed:exceptions.filter(e=>!e.alreadyConfirmed).length,
    halfDayShortfalls:exceptions.filter(e=>e.sourceType==='half_day').length,
    lateMarkLops:exceptions.filter(e=>e.sourceType==='late_lop').length,
    noShows:exceptions.filter(e=>e.sourceType==='absent').length,
   },
   exceptions,
  });
 }));

 app.post('/api/payroll/drafts/:id/confirm-exceptions',auth,can('payroll.prepare','payroll.close'),wrap(async(req,res)=>{
  const d=z.object({
   items:z.array(z.object({
    employeeId:z.string().uuid(),
    rosterId:z.string().uuid(),
    absenceDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dayFraction:z.coerce.number().refine(v=>v===0.5||v===1,'dayFraction must be 0.5 or 1.'),
    sourceType:z.enum(['half_day','late_lop','absent','manual']).default('manual'),
    reason:z.string().trim().min(3).max(500),
   })).min(1).max(200),
  }).parse(req.body);

  let confirmedCount=0,skippedCount=0;
  await requestScopedDb(db,req.user).transaction(async q=>{
   const c=req.user.company_id;
   const drafts=await q('SELECT d.id,d.period,d.status,r.state FROM payroll_period_drafts d LEFT JOIN payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id WHERE d.id=? AND d.company_id=?',[req.params.id,c]);
   if(!drafts.length)throw Object.assign(new Error('Draft not found.'),{status:404});
   if(drafts[0].status==='Sealed'||drafts[0].state==='Sealed')throw Object.assign(new Error('Cannot modify confirmed exceptions on a sealed period.'),{status:409});
   const now=new Date().toISOString();
   for(const item of d.items){
    const roster=await q('SELECT id FROM active_shift_rosters WHERE id=? AND company_id=? AND employee_id=?',[item.rosterId,c,item.employeeId]);
    if(!roster.length)throw Object.assign(new Error(`Roster ${item.rosterId} not found for employee.`),{status:404});
    const existing=await q('SELECT id FROM payroll_confirmed_absences WHERE company_id=? AND employee_id=? AND absence_date=? AND revoked_at IS NULL',[c,item.employeeId,item.absenceDate]);
    if(existing.length){skippedCount++;continue}
    await q(
     'INSERT INTO payroll_confirmed_absences(id,company_id,employee_id,absence_date,roster_id,reason,confirmed_at,confirmed_by,day_fraction,source_type) VALUES(?,?,?,?,?,?,?,?,?,?)',
     [randomUUID(),c,item.employeeId,item.absenceDate,item.rosterId,item.reason,now,req.user.id,item.dayFraction,item.sourceType]
    );
    confirmedCount++;
   }
   await audit(q,req.user,'payroll.exceptions_batch_confirmed',`${req.params.id}:confirmed=${confirmedCount}:skipped=${skippedCount}`);
  });
  res.status(201).json({confirmedCount,skippedCount});
 }));

 app.post('/api/payroll/drafts',auth,can('attendance.write'),wrap(async(req,res)=>{const d=z.object({period}).parse(req.body),id=randomUUID();await requestScopedDb(db,req.user).transaction(async q=>{await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);const existing=await q('SELECT id FROM payroll_period_drafts WHERE company_id=? AND period=?',[req.user.company_id,d.period]);if(existing.length)throw Object.assign(new Error('A draft already exists for this period.'),{status:409});await q('INSERT INTO payroll_period_drafts(id,company_id,period,created_at,created_by) VALUES(?,?,?,?,?)',[id,req.user.company_id,d.period,new Date().toISOString(),req.user.id]);await audit(q,req.user,'payroll.draft_created',id)});res.status(201).json({id})}));
}
