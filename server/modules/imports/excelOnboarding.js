import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { requestScopedDb } from '../../db-scoped-view.js';
import { advanceEmployeeCodeSeriesIfNeeded, createEmployment } from '../../organization.js';
import { initializePreboardingForEmployee } from '../../lifecycle-compliance.js';
import { isFlagActive } from '../flags/flagsCache.js';
import { siteWeeklyOff } from '../onboarding/siteWeeklyOff.js';
import { addDaysYmd, buildShiftWindowUtc, localPartsInZone } from '../../../shared/attendance/punchCalculator.js';
import { checkIdempotencyRun, saveIdempotencyRun, sha256Hex } from './importHelpers.js';

const path = '/api/imports/onboarding';
const fail = (message, status=400) => Object.assign(new Error(message), {status});
const text = n => z.string().trim().min(1).max(n);
const key = x => x.trim().toLowerCase();
const rowSchema = z.object({
  row:z.number().int().positive(), number:text(64), first:text(100), last:z.string().trim().max(100),
  email:text(190).email().transform(key), phone:z.string().trim().max(40),
  site:text(64), department:text(150), designation:text(150), shift:text(32),
  workMode:z.enum(['Site','Office','WFH','Duty']), manager:z.string().trim().max(64),
  hireDate:text(10).refine(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d),
  days:z.array(z.number().int().min(0).max(6)).min(1).max(6).nullable()
}).strict();

async function plan(q,c,rows) {
  const people=await q('SELECT id,employee_number,display_name,email,status FROM employees WHERE company_id=?',[c]);
  const sites=await q("SELECT id,code,time_zone FROM sites WHERE company_id=? AND status='Active'",[c]);
  const masters=await q("SELECT id,kind,name FROM org_masters WHERE company_id=? AND status='Active'",[c]);
  const shifts=await q("SELECT * FROM shift_masters WHERE company_id=? AND status='Active'",[c]);
  const locks=await q("SELECT d.period FROM payroll_period_drafts d JOIN payroll_reconciliation r ON r.draft_id=d.id AND r.company_id=d.company_id WHERE d.company_id=? AND r.state IN ('Closing','Sealed')",[c]);
  const numbers=new Map(people.map(p=>[key(p.employee_number),p]));
  const emails=new Set(people.filter(p=>p.email).map(p=>key(p.email)));
  const now=new Date().toISOString(), batch=new Map(), defaults=new Map();
  for(const raw of rows){
    const parsed=rowSchema.safeParse(raw);
    if(!parsed.success) throw fail('Row '+raw?.row+': check '+parsed.error.issues.map(i=>i.path.join('.')).join(', ')+'.');
    const d=parsed.data, code=key(d.number);
    const error=msg=>fail('Row '+d.row+': '+msg);
    if(numbers.has(code)||batch.has(code)) throw error('Employee number already exists. Only new employees can be onboarded.');
    if(emails.has(d.email)) throw error('Duplicate work email.');
    emails.add(d.email);
    const name=(d.first+' '+d.last).trim();
    if(name.length>150)throw error('Full name exceeds 150 characters.');
    const site=sites.find(s=>key(s.code)===key(d.site));
    const shift=shifts.find(s=>key(s.code)===key(d.shift));
    if(!site||!shift||(shift.site_id&&shift.site_id!==site.id))throw error('Choose an active shift for this site.');
    function master(kind,value){
      const match=masters.filter(m=>m.kind===kind&&key(m.name)===key(value));
      if(match.length!==1)throw error('Check the active '+kind+' name.');
      return match[0].id;
    }
    const today=localPartsInZone(now,site.time_zone).date;
    const from=d.hireDate>today?d.hireDate:today, to=addDaysYmd(from,29);
    const locked=locks.find(x=>x.period>=from.slice(0,7)&&x.period<=to.slice(0,7));
    if(locked)throw error('Attendance is locked for '+locked.period+'.');
    const days=d.days;
    if(days&&new Set(days).size!==days.length)throw error('Repeated weekly day off.');
    const roster=[],patterns=new Set();
    for(let i=0;i<30;i++){
      const date=addDaysYmd(from,i), cacheKey=site.id+date;
      if(!days&&!defaults.has(cacheKey)) defaults.set(cacheKey,await siteWeeklyOff(q,c,site.id,date));
      const off=days||defaults.get(cacheKey);
      if(!off.length)throw error('Specify weekly days off or configure the site calendar.');
      patterns.add(off.map(i=>['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][i]).join(', '));
      if(off.includes(new Date(date).getUTCDay()))continue;
      const win=buildShiftWindowUtc({attendanceDate:date,startTime:shift.start_time,endTime:shift.end_time,
        overnight:!!Number(shift.overnight),timeZone:site.time_zone,captureBeforeMinutes:Number(shift.capture_before_minutes),
        captureAfterMinutes:Number(shift.capture_after_minutes)});
      if(roster.length&&Date.parse(win.shiftStartUtc)-Date.parse(roster.at(-1).shiftEndUtc)<Number(shift.min_rest_hours)*3600000)
        throw error('Shift does not allow enough rest between workdays.');
      roster.push({date,...win});
    }
    if(!roster.length)throw error('No workdays in the first 30 days.');
    batch.set(code,{d,name,from,to,siteId:site.id,departmentId:master('department',d.department),
      designationId:master('designation',d.designation),shift,roster,off:[...patterns].join(' / ')});
  }
  for(const [code,item] of batch){
    const seen=new Set([code]);
    let manager=key(item.d.manager);
    while(manager){
      if(seen.has(manager))throw fail('Row '+item.d.row+': circular reporting line.');
      seen.add(manager);
      const parent=batch.get(manager);
      if(!parent&&numbers.get(manager)?.status!=='Active')throw fail('Row '+item.d.row+': manager must be active or included in this workbook.');
      manager=parent?key(parent.d.manager):'';
    }
    const k=key(item.d.manager);
    item.managerId=numbers.get(k)?.id||null;
    item.managerName=batch.get(k)?.name||numbers.get(k)?.display_name||'';
  }
  return [...batch.values()];
}

async function insert(q,user,items){
  const c=user.company_id,now=new Date().toISOString();
  const ids=new Map(items.map(x=>[key(x.d.number),randomUUID()]));
  for(const item of items){
    const {d,name}=item,id=ids.get(key(d.number));
    await q('INSERT INTO employees(id,company_id,employee_number,first_name,last_name,display_name,email,phone,work_mode_default,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [id,c,d.number,d.first,d.last,name,d.email,d.phone||null,d.workMode,'Active',now]);
    await advanceEmployeeCodeSeriesIfNeeded(q,c,d.number);
    await createEmployment(q,user,id,{...item,hireDate:d.hireDate});
    await initializePreboardingForEmployee(q,c,id);
  }
  for(const {d,managerId,from,shift:m,roster} of items){
    const id=ids.get(key(d.number));
    if(d.manager){
      const parent=managerId||ids.get(key(d.manager));
      await q('INSERT INTO reporting_lines(employee_id,company_id,manager_employee_id) VALUES(?,?,?)',[id,c,parent]);
      await q('INSERT INTO person_relationships(id,company_id,employee_id,manager_employee_id,relationship_type,source,effective_from,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
        [randomUUID(),c,id,parent,'PRIMARY','CSV_IMPORT',d.hireDate,now,now]);
    }
    await q('INSERT INTO employee_shift_assignments(id,company_id,employee_id,effective_from,effective_to,shift_master_id,weekly_off_json,reason,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
      [randomUUID(),c,id,from,null,m.id,d.days?JSON.stringify(d.days):null,'Excel onboarding',user.id,now]);
    for(const w of roster){
      await q('INSERT INTO shift_rosters(id,company_id,employee_id,shift_date,shift_start,shift_end,capture_start,capture_end,grace_minutes,created_at,created_by,shift_master_id,shift_version,status,break_minutes,half_day_minutes,min_present_minutes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [randomUUID(),c,id,w.date,w.shiftStartUtc,w.shiftEndUtc,w.captureStartUtc,w.captureEndUtc,Number(m.grace_minutes),now,user.id,m.id,Number(m.version),'Published',Number(m.break_minutes),Number(m.half_day_minutes),Number(m.min_present_minutes)]);
    }
  }
}

export function registerExcelOnboarding(app,{db,auth,can,wrap,audit}){
  app.post('/api/imports/onboarding',auth,can('people.write'),wrap(async(req,res)=>{
    if(req.siteScope||!['attendance.write','access.employees'].every(p=>req.user.permissions.includes(p))||
       !isFlagActive(req.moduleState,'MOD_SHIFTS_ROSTER'))throw fail('Company-wide employee, reporting and attendance administration required.',403);
    const {rows,preview}=z.object({rows:z.array(z.unknown()).min(1).max(500),preview:z.string().length(64).optional()}).strict().parse(req.body);
    const c=req.user.company_id;
    const result=await requestScopedDb(db,req.user).transaction(async q=>{
      const hash=sha256Hex(JSON.stringify({rows,preview}));
      if(preview){
        await q('UPDATE companies SET name=name WHERE id=?',[c]);
        const prev=await checkIdempotencyRun(q,c,path,preview,hash);
        if(prev)return prev.body;
      }
      const items=await plan(q,c,rows);
      const stamp=sha256Hex(JSON.stringify([c,req.user.id,items]));
      if(!preview)return {preview:stamp,employees:items.map(({d,name,managerName,from,to,off,roster})=>({
        row:d.row,number:d.number,name,manager:managerName,site:d.site,shift:d.shift,off,from,to,days:roster.length
      }))};
      if(stamp!==preview)throw fail('Details changed. Select the workbook again to refresh the preview.',409);
      await insert(q,req.user,items);
      const saved={imported:items.length,managers:items.filter(x=>x.d.manager).length,rosters:items.reduce((n,x)=>n+x.roster.length,0)};
      await audit(q,req.user,'employee.excel_onboarded',String(items.length));
      await saveIdempotencyRun(q,randomUUID(),c,path,preview,hash,201,saved);
      return saved;
    });
    res.status(preview?201:200).json(result);
  }));
}
