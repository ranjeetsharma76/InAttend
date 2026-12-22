import {requestScopedDb} from './db-scoped-view.js';
import {neutralizeCsvCell as safeCsv} from '../shared/imports/csvUtils.js';
import {createHash,randomUUID} from 'node:crypto';
import {z} from 'zod';
import {payrollCoverage} from './payroll-coverage.js';
import {punchMatchesPeriod} from './sealed-time.js';
import {assertEmployeeSitePeriod} from './site-scope.js';
const fail=(message,status)=>Object.assign(new Error(message),{status});
const hash=s=>createHash('sha256').update(s,'utf8').digest('hex');
const item=z.object({employeeId:z.string().uuid(),workedMinutes:z.number().int().min(0).max(100000),approvedOvertimeMinutes:z.number().int().min(0).max(100000),leaveDays:z.number().min(0).max(31),payableDays:z.number().min(0).max(31)}).strict();
const dateBounds=p=>({start:p+'-01',next:new Date(Date.UTC(Number(p.slice(0,4)),Number(p.slice(5,7)),1)).toISOString().slice(0,10)});
async function employees(q,c,p){const {start,next}=dateBounds(p);return q('SELECT DISTINCT e.id,e.employee_number,e.display_name FROM employees e JOIN employments m ON m.employee_id=e.id AND m.company_id=e.company_id WHERE e.company_id=? AND m.start_date<? AND (m.end_date IS NULL OR m.end_date>=?) ORDER BY e.id',[c,next,start])}
export async function assertReady(q,c,draft,snapshotId,{calculatedArrears=false}={}){
 const {start,next}=dateBounds(draft.period);
 if(new Date(Date.now()-2*86400000).toISOString().slice(0,10)<next)throw fail('The period must have ended at every site before preparing or closing.',409);
 const ss=await q('SELECT payload,sha256 FROM payroll_evidence_snapshots WHERE id=? AND draft_id=? AND company_id=?',[snapshotId,draft.id,c]);if(!ss.length)throw fail('Evidence snapshot not found for this draft.',404);
 if(hash(ss[0].payload)!==ss[0].sha256)throw fail('Evidence snapshot integrity verification failed.',409);
 const snapshot=JSON.parse(ss[0].payload),rosters=await q('SELECT id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes FROM active_shift_rosters WHERE company_id=? AND shift_date>=? AND shift_date<? ORDER BY employee_id,shift_date,id LIMIT 5001',[c,start,next]);
 if(rosters.length>5000)throw fail('Too many shifts to reconcile.',409);
 const current=[];let count=0;
 for(const r of rosters){const punches=await q('SELECT id,occurred_at,direction,source,work_mode FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id LIMIT 101',[c,r.employee_id,r.capture_start,r.capture_end]);count+=punches.length;if(punches.length>100||count>50000)throw fail('Too many punches to reconcile.',409);current.push({...r,punches})}
 if(JSON.stringify(current)!==JSON.stringify(snapshot.shifts))throw fail('Rostered evidence changed; capture and review a new snapshot.',409);
 const pendingLeave=await q('SELECT COUNT(*) AS n FROM leave_requests WHERE company_id=? AND status=? AND start_date<? AND end_date>=?',[c,'Pending',next,start]);
 const pendingRegRows=await q('SELECT employee_id,occurred_at FROM regularization_requests WHERE company_id=? AND status=?',[c,'Pending']);
 let pendingRegCount=0;
 for(const t of pendingRegRows)if(await punchMatchesPeriod(q,c,t.employee_id,t.occurred_at,draft.period)){pendingRegCount++;break}
 const held=await q("SELECT COUNT(*) AS n FROM device_event_log WHERE company_id=? AND status IN ('unmapped','sealed_hold','rejected')",[c]);
 if(Number(pendingLeave[0].n)||pendingRegCount||Number(held[0].n))throw fail('Resolve pending leave, regularizations and held or rejected device events before proceeding.',409);
 const pendingHoliday=await q("SELECT COUNT(*) AS n FROM holiday_requests r JOIN optional_holidays h ON h.id=r.holiday_id AND h.company_id=r.company_id WHERE r.company_id=? AND r.status='Pending' AND h.holiday_date>=? AND h.holiday_date<?",[c,start,next]);if(Number(pendingHoliday[0].n))throw fail('Resolve pending optional holiday requests before proceeding.',409);
 const pendingOvertime=await q("SELECT COUNT(*) AS n FROM overtime_requests o JOIN active_shift_rosters r ON r.id=o.roster_id AND r.company_id=o.company_id WHERE o.company_id=? AND o.status='Pending' AND r.shift_date>=? AND r.shift_date<?",[c,start,next]);
 if(Number(pendingOvertime[0].n))throw fail('Resolve pending overtime requests before proceeding.',409);
 const arrears=await q("SELECT a.status,COUNT(*) AS n FROM payroll_arrears a WHERE a.company_id=? AND a.target_draft_id=? AND a.status IN ('Pending','Approved') AND NOT EXISTS (SELECT 1 FROM payroll_arrears_voids v WHERE v.company_id=a.company_id AND v.arrears_id=a.id) GROUP BY a.status",[c,draft.id]);
 if(arrears.some(x=>x.status==='Pending'&&Number(x.n)))throw fail('Resolve pending arrears before proceeding.',409);
 if(!calculatedArrears&&arrears.some(x=>x.status==='Approved'&&Number(x.n)))throw fail('Approved arrears require the calculated payroll workflow; manual handoff cannot apply them.',409);
 const coverage=await payrollCoverage(q,c,draft.period);if(coverage.outsideCount||coverage.ambiguousWindows||coverage.uncertainSite)throw fail('Review punches outside shift windows or with ambiguous site/window assignments before proceeding.',409);
 return {snapshotSha256:ss[0].sha256};
}
export function registerManualPayroll(app,{db,auth,can,canAtSiteRead,wrap,audit}){
 const sqlite=()=>{if(!['sqlite','mssql'].includes(db.provider))throw fail('Manual handoff requires a verified transaction provider.',409)};
 const siteManual=async req=>{sqlite();const period=z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).parse(req.query.period),company=req.user.company_id;return requestScopedDb(db,req.user).transaction(async q=>{
  const rows=await q("SELECT h.id,h.payload,h.sha256,h.decided_at FROM manual_payroll_handoffs h JOIN payroll_period_drafts d ON d.id=h.draft_id AND d.company_id=h.company_id WHERE h.company_id=? AND d.period=? AND h.status='Closed' ORDER BY h.decided_at DESC,h.id DESC LIMIT 1",[company,period]);if(!rows.length)throw fail('Closed handoff not found.',404);const h=rows[0];if(hash(h.payload)!==h.sha256)throw fail('Handoff integrity verification failed.',409);const data=JSON.parse(h.payload);if(data.period!==period||!Array.isArray(data.records))throw fail('Invalid handoff.',409);
  const visible=[];for(const r of data.records){try{await assertEmployeeSitePeriod(q,company,r.employeeId,period,req.siteScope);visible.push(r)}catch(e){if(e.status!==404)throw e}}if(req.siteScope&&!visible.length)throw fail('Closed handoff not found.',404);return {id:h.id,sha256:h.sha256,period,closedAt:h.decided_at,records:visible,limitations:'Manually entered attendance values; no salary or statutory calculation.'};
 })};
 app.get('/api/payroll/site-manual',auth,canAtSiteRead('payroll.read'),wrap(async(req,res)=>res.json(await siteManual(req))));
 app.get('/api/payroll/site-manual.csv',auth,canAtSiteRead('payroll.read'),wrap(async(req,res)=>{const h=await siteManual(req),cell=safeCsv,rows=[['handoff_id','handoff_sha256','period','employee_id','employee_number','worked_minutes','approved_overtime_minutes','leave_days','payable_days','closed_at']];for(const r of h.records)rows.push([h.id,h.sha256,h.period,r.employeeId,r.employeeNumber,r.workedMinutes,r.approvedOvertimeMinutes,r.leaveDays,r.payableDays,h.closedAt]);res.type('text/csv').set('Content-Disposition',`attachment; filename="inattend-site-manual-${h.period}.csv"`).send(rows.map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n')}));
 app.get('/api/payroll/drafts/:id/manual',auth,can('payroll.read'),wrap(async(req,res)=>{
  const c=req.user.company_id,d=await requestScopedDb(db,req.user).query('SELECT id,period FROM payroll_period_drafts WHERE id=? AND company_id=?',[req.params.id,c]);if(!d.length)throw fail('Draft not found.',404);
  const people=await employees(requestScopedDb(db,req.user).query,c,d[0].period),packages=await requestScopedDb(db,req.user).query('SELECT id,status,prepared_by,prepared_at,decided_by,decided_at,decision_note,reopened_by,reopened_at,reopen_note,payload,sha256 FROM manual_payroll_handoffs WHERE draft_id=? AND company_id=? ORDER BY prepared_at DESC',[d[0].id,c]);
  res.json({period:d[0].period,employees:people,packages:packages.map(x=>{if(hash(x.payload)!==x.sha256)throw fail('Handoff integrity verification failed.',409);return {...x,payload:JSON.parse(x.payload)}})});
 }));
 app.post('/api/payroll/drafts/:id/manual',auth,can('payroll.prepare'),wrap(async(req,res)=>{
  sqlite();const d=z.object({snapshotId:z.string().uuid(),records:z.array(item).min(1).max(1000),certify:z.literal(true)}).strict().parse(req.body),id=randomUUID(),c=req.user.company_id;
  await requestScopedDb(db,req.user).transaction(async q=>{await q('UPDATE companies SET name=name WHERE id=?',[c]);const drafts=await q('SELECT id,period FROM payroll_period_drafts WHERE id=? AND company_id=?',[req.params.id,c]);if(!drafts.length)throw fail('Draft not found.',404);const draft=drafts[0];
   if((await q("SELECT id FROM manual_payroll_handoffs WHERE company_id=? AND draft_id=? AND status IN ('Submitted','Closed')",[c,draft.id])).length)throw fail('An active handoff already exists for this period.',409);
   const eligible=await employees(q,c,draft.period),ids=new Set(d.records.map(r=>r.employeeId));if(ids.size!==d.records.length||ids.size!==eligible.length||eligible.some(e=>!ids.has(e.id)))throw fail('Provide exactly one row for every employee employed in the period.',409);
   const source=await assertReady(q,c,draft,d.snapshotId),preparedAt=new Date().toISOString(),byId=new Map(eligible.map(e=>[e.id,e]));
   const records=d.records.map(r=>({...r,employeeNumber:byId.get(r.employeeId).employee_number})).sort((a,b)=>a.employeeId.localeCompare(b.employeeId));
   const payload=JSON.stringify({version:1,kind:'manual_attendance_handoff',companyId:c,period:draft.period,snapshotId:d.snapshotId,snapshotSha256:source.snapshotSha256,preparedAt,preparedBy:req.user.id,records,limitations:'Manually entered attendance values; no salary or statutory calculation. Source evidence can change after close.'});
   await q('INSERT INTO manual_payroll_handoffs(id,company_id,draft_id,snapshot_id,status,payload,sha256,prepared_by,prepared_at) VALUES(?,?,?,?,?,?,?,?,?)',[id,c,draft.id,d.snapshotId,'Submitted',payload,hash(payload),req.user.id,preparedAt]);await audit(q,req.user,'payroll.manual_submitted',id);
  });res.status(201).json({id});
 }));
 app.post('/api/payroll/manual/:id/decision',auth,can('payroll.close'),wrap(async(req,res)=>{
  sqlite();const d=z.object({decision:z.enum(['Close','Reject']),note:z.string().trim().min(1).max(500),certify:z.literal(true)}).strict().parse(req.body),c=req.user.company_id;
  await requestScopedDb(db,req.user).transaction(async q=>{await q('UPDATE companies SET name=name WHERE id=?',[c]);const rows=await q('SELECT h.*,d.period FROM manual_payroll_handoffs h JOIN payroll_period_drafts d ON d.id=h.draft_id AND d.company_id=h.company_id WHERE h.id=? AND h.company_id=?',[req.params.id,c]);if(!rows.length)throw fail('Handoff not found.',404);const h=rows[0];if(h.status!=='Submitted')throw fail('Handoff has already been decided.',409);if(h.prepared_by===req.user.id)throw fail('A different authorized reviewer must decide.',403);if(hash(h.payload)!==h.sha256)throw fail('Handoff integrity verification failed.',409);
   if(d.decision==='Close'){const data=JSON.parse(h.payload),eligible=await employees(q,c,h.period),ids=new Set(data.records.map(x=>x.employeeId));if(ids.size!==eligible.length||eligible.some(e=>!ids.has(e.id)))throw fail('The period employee population changed; reject and prepare again.',409);await assertReady(q,c,{id:h.draft_id,period:h.period},h.snapshot_id)}
   await q('UPDATE manual_payroll_handoffs SET status=?,decided_by=?,decided_at=?,decision_note=? WHERE id=? AND company_id=?',[d.decision==='Close'?'Closed':'Rejected',req.user.id,new Date().toISOString(),d.note,h.id,c]);await audit(q,req.user,d.decision==='Close'?'payroll.manual_closed':'payroll.manual_rejected',h.id);
  });res.status(204).end();
 }));
 app.post('/api/payroll/manual/:id/reopen',auth,can('payroll.close'),wrap(async(req,res)=>{
  sqlite();const d=z.object({reason:z.string().trim().min(1).max(500),certify:z.literal(true)}).strict().parse(req.body),c=req.user.company_id;
  await requestScopedDb(db,req.user).transaction(async q=>{const rows=await q('SELECT status,payload,sha256 FROM manual_payroll_handoffs WHERE id=? AND company_id=?',[req.params.id,c]);if(!rows.length)throw fail('Handoff not found.',404);if(rows[0].status!=='Closed')throw fail('Only a closed handoff can be reopened.',409);if(hash(rows[0].payload)!==rows[0].sha256)throw fail('Handoff integrity verification failed.',409);
   await q('UPDATE manual_payroll_handoffs SET status=?,reopened_by=?,reopened_at=?,reopen_note=? WHERE id=? AND company_id=?',['Reopened',req.user.id,new Date().toISOString(),d.reason,req.params.id,c]);await audit(q,req.user,'payroll.manual_reopened',req.params.id)
  });res.status(204).end();
 }));
 app.get('/api/payroll/manual/:id/export',auth,can('payroll.read'),wrap(async(req,res)=>{
  const rows=await requestScopedDb(db,req.user).query('SELECT * FROM manual_payroll_handoffs WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!rows.length)throw fail('Handoff not found.',404);const h=rows[0];if(h.status!=='Closed')throw fail('Only a closed handoff can be exported.',409);if(hash(h.payload)!==h.sha256)throw fail('Handoff integrity verification failed.',409);
  res.json({version:1,state:'Closed',sha256:h.sha256,closedAt:h.decided_at,closedBy:h.decided_by,decisionNote:h.decision_note,handoff:JSON.parse(h.payload)});
 }));
 app.get('/api/payroll/manual/:id/export.csv',auth,can('payroll.read'),wrap(async(req,res)=>{
  const rows=await requestScopedDb(db,req.user).query('SELECT * FROM manual_payroll_handoffs WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!rows.length)throw fail('Handoff not found.',404);const h=rows[0];if(h.status!=='Closed')throw fail('Only a closed handoff can be exported.',409);if(hash(h.payload)!==h.sha256)throw fail('Handoff integrity verification failed.',409);
  const data=JSON.parse(h.payload),cell=safeCsv;
  const csv=[['handoff_id','handoff_sha256','company_id','period','snapshot_id','employee_id','employee_number','worked_minutes','approved_overtime_minutes','leave_days','payable_days','closed_at']];
  for(const r of data.records)csv.push([h.id,h.sha256,data.companyId,data.period,data.snapshotId,r.employeeId,r.employeeNumber,r.workedMinutes,r.approvedOvertimeMinutes,r.leaveDays,r.payableDays,h.decided_at]);
  res.type('text/csv').set('Content-Disposition',`attachment; filename="inattend-manual-handoff-${h.id}.csv"`).send(csv.map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n');
 }));
}
