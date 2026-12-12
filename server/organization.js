import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_TIME_ZONE } from './database.js';

// Organization foundation. Simple mode is one company with one default site; Advanced mode adds more
// companies, sites and masters. Both use these same tables and stable IDs (spec section 06).
export const MASTER_KINDS = ['department','designation','cost_centre','employment_type','team'];
const fail=(message,status)=>Object.assign(new Error(message),{status});
const text=(min,max)=>z.string().trim().min(min).max(max);
const isoDate=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const t=new Date(`${v}T00:00:00.000Z`);return Number.isFinite(t.getTime())&&t.toISOString().slice(0,10)===v},'Invalid date.');
const optId=z.string().uuid().optional().nullable().or(z.literal('').transform(()=>undefined));
const today=()=>new Date().toISOString().slice(0,10);
const dayBefore=d=>{const t=new Date(`${d}T00:00:00.000Z`);t.setUTCDate(t.getUTCDate()-1);return t.toISOString().slice(0,10)};
const zone=z.string().max(64).refine(v=>{try{new Intl.DateTimeFormat('en',{timeZone:v});return true}catch{return false}},'Unknown time zone.');

export async function defaultSiteFor(q,companyId){
  const rows=await q('SELECT id FROM sites WHERE company_id=? AND status=? ORDER BY created_at,code LIMIT 1',[companyId,'Active']);
  if(!rows.length)throw fail('Create a site before adding employees.',400);
  return rows[0].id;
}
async function checkRefs(q,companyId,d){
  if(d.siteId&&!(await q('SELECT id FROM sites WHERE id=? AND company_id=? AND status=?',[d.siteId,companyId,'Active'])).length)throw fail('Site not found.',404);
  for(const [key,kind] of [['departmentId','department'],['designationId','designation'],['costCentreId','cost_centre'],['employmentTypeId','employment_type']])
    if(d[key]&&!(await q('SELECT id FROM org_masters WHERE id=? AND company_id=? AND kind=? AND status=?',[d[key],companyId,kind,'Active'])).length)throw fail(`${kind.replace('_',' ')} not found.`,404);
}
// Creates an employment span and its first assignment inside the caller's transaction.
export async function createEmployment(q,user,employeeId,d){
  await checkRefs(q,user.company_id,d);
  const employmentId=randomUUID(),now=new Date().toISOString();
  await q('INSERT INTO employments(id,company_id,employee_id,start_date,employment_type_id,created_at,created_by) VALUES(?,?,?,?,?,?,?)',[employmentId,user.company_id,employeeId,d.hireDate,d.employmentTypeId||null,now,user.id]);
  await q('INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,department_id,designation_id,cost_centre_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),user.company_id,employeeId,employmentId,d.hireDate,d.siteId,d.departmentId||null,d.designationId||null,d.costCentreId||null,now,user.id]);
  return employmentId;
}

export function registerOrganization(app,{db,auth,can,canAtSite,wrap,audit}){
  // Companies the user is authorized for (role assignment or home company).
  app.get('/api/org/companies',auth,wrap(async(req,res)=>res.json(await db.query(`SELECT id,name,created_at FROM companies WHERE id IN (${req.user.companies.map(()=>'?').join(',')}) ORDER BY name`,req.user.companies))));
  // A new legal entity. The creator receives the same roles there that they hold in the current company.
  app.post('/api/org/companies',auth,can('org.write'),wrap(async(req,res)=>{
    const d=z.object({name:text(1,160),siteName:text(1,150).default('Main site'),timeZone:zone.default(DEFAULT_TIME_ZONE)}).parse(req.body),id=randomUUID(),now=new Date().toISOString();
    await db.transaction(async q=>{
      const same=await q(`SELECT id FROM companies WHERE LOWER(name)=LOWER(?) AND id IN (${req.user.companies.map(()=>'?').join(',')})`,[d.name,...req.user.companies]);if(same.length)throw fail('A company with this name already exists.',409);
      await q('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[id,d.name,now]);
      await q('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),id,'MAIN',d.siteName,d.timeZone,'Active',now]);
      const roles=await q('SELECT role FROM role_assignments WHERE user_id=? AND company_id=? AND role<>? AND site_id IS NULL',[req.user.id,req.user.company_id,'manager']);
      for(const r of roles)await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),req.user.id,id,r.role,now,req.user.id]);
      await audit(q,req.user,'company.created',id);
    });
    res.status(201).json({id});
  }));

  app.get('/api/org/sites',auth,canAtSite('org.read'),wrap(async(req,res)=>{const filter=req.siteScope?` AND s.id IN (${req.siteScope.map(()=>'?').join(',')})`:'';res.json(await db.query(`SELECT s.id,s.code,s.name,s.time_zone,s.status,(SELECT COUNT(*) FROM employee_assignments a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.company_id=s.company_id AND a.site_id=s.id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) AND e.status=?) AS headcount FROM sites s WHERE s.company_id=?${filter} ORDER BY s.code`,[today(),today(),'Active',req.user.company_id,...(req.siteScope||[])]))}));
  app.post('/api/org/sites',auth,can('org.write'),wrap(async(req,res)=>{
    const d=z.object({code:text(1,32).transform(v=>v.toUpperCase()),name:text(1,150),timeZone:zone}).parse(req.body),id=randomUUID();
    await db.transaction(async q=>{const now=new Date().toISOString();await q('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[id,req.user.company_id,d.code,d.name,d.timeZone,'Active',now]);await q('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),req.user.company_id,id,'0001-01-01',d.timeZone,now,req.user.id]);await audit(q,req.user,'site.created',id)});
    res.status(201).json({id});
  }));
  app.patch('/api/org/sites/:id',auth,can('org.write'),wrap(async(req,res)=>{
    const d=z.object({name:text(1,150).optional(),timeZone:zone.optional(),status:z.enum(['Active','Inactive']).optional()}).parse(req.body);
    await db.transaction(async q=>{
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);const rows=await q('SELECT id,name,time_zone,status FROM sites WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!rows.length)throw fail('Site not found.',404);
      if(d.status==='Inactive'){const used=await q('SELECT a.id FROM employee_assignments a JOIN employees e ON e.id=a.employee_id WHERE a.site_id=? AND e.status=? AND (a.effective_to IS NULL OR a.effective_to>=?) LIMIT 1',[req.params.id,'Active',today()]);if(used.length)throw fail('Transfer active employees before deactivating this site.',409);const others=await q('SELECT id FROM sites WHERE company_id=? AND status=? AND id<>?',[req.user.company_id,'Active',req.params.id]);if(!others.length)throw fail('At least one active site is required.',409)}
      const r=rows[0];if(d.timeZone&&d.timeZone!==r.time_zone){const history=await q('SELECT id FROM site_time_zones WHERE site_id=? AND company_id=?',[r.id,req.user.company_id]);const now=new Date().toISOString(),effective=new Intl.DateTimeFormat('en-CA',{timeZone:r.time_zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());if(!history.length)await q('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),req.user.company_id,r.id,'0001-01-01',r.time_zone,now,'baseline:assumed']);const same=await q('SELECT id FROM site_time_zones WHERE site_id=? AND effective_from=?',[r.id,effective]);if(same.length)throw fail('A time-zone change is already recorded for this site today.',409);await q('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),req.user.company_id,r.id,effective,d.timeZone,now,req.user.id])}await q('UPDATE sites SET name=?,time_zone=?,status=? WHERE id=? AND company_id=?',[d.name??r.name,d.timeZone??r.time_zone,d.status??r.status,req.params.id,req.user.company_id]);await audit(q,req.user,'site.updated',req.params.id);
    });
    res.status(204).end();
  }));

  app.get('/api/org/masters',auth,can('org.read'),wrap(async(req,res)=>{
    const kind=req.query.kind?z.enum(MASTER_KINDS).parse(req.query.kind):null;
    res.json(await db.query(`SELECT id,kind,code,name,parent_id,status FROM org_masters WHERE company_id=?${kind?' AND kind=?':''} ORDER BY kind,name`,kind?[req.user.company_id,kind]:[req.user.company_id]));
  }));
  app.post('/api/org/masters',auth,can('org.write'),wrap(async(req,res)=>{
    const d=z.object({kind:z.enum(MASTER_KINDS),code:text(1,32).transform(v=>v.toUpperCase()),name:text(1,150),parentId:optId}).parse(req.body),id=randomUUID();
    await db.transaction(async q=>{
      if(d.parentId&&!(await q('SELECT id FROM org_masters WHERE id=? AND company_id=? AND kind=?',[d.parentId,req.user.company_id,d.kind])).length)throw fail('Parent not found.',404);
      await q('INSERT INTO org_masters(id,company_id,kind,code,name,parent_id,status,created_at) VALUES(?,?,?,?,?,?,?,?)',[id,req.user.company_id,d.kind,d.code,d.name,d.parentId||null,'Active',new Date().toISOString()]);await audit(q,req.user,`org.${d.kind}.created`,id);
    });
    res.status(201).json({id});
  }));
  app.patch('/api/org/masters/:id',auth,can('org.write'),wrap(async(req,res)=>{
    const d=z.object({name:text(1,150).optional(),status:z.enum(['Active','Inactive']).optional()}).parse(req.body);
    await db.transaction(async q=>{const rows=await q('SELECT name,status FROM org_masters WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!rows.length)throw fail('Not found.',404);await q('UPDATE org_masters SET name=?,status=? WHERE id=? AND company_id=?',[d.name??rows[0].name,d.status??rows[0].status,req.params.id,req.user.company_id]);await audit(q,req.user,'org.master.updated',req.params.id)});
    res.status(204).end();
  }));

  // Employee profile with full employment and assignment history.
  app.get('/api/employees/:id',auth,can('people.read'),wrap(async(req,res)=>{
    const c=req.user.company_id,id=z.string().uuid().parse(req.params.id);
    const e=await db.query('SELECT id,employee_number,display_name,email,status,created_at,birthday_mmdd FROM employees WHERE id=? AND company_id=?',[id,c]);if(!e.length)throw fail('Employee not found.',404);
    const [employments,assignments,account,manager,reports]=await Promise.all([
      db.query('SELECT em.id,em.start_date,em.end_date,em.end_reason,t.name AS employment_type FROM employments em LEFT JOIN org_masters t ON t.id=em.employment_type_id WHERE em.employee_id=? AND em.company_id=? ORDER BY em.start_date DESC',[id,c]),
      db.query('SELECT a.id,a.employment_id,a.effective_from,a.effective_to,a.site_id,a.department_id,a.designation_id,a.cost_centre_id,s.name AS site_name,dp.name AS department_name,dg.name AS designation_name,cc.name AS cost_centre_name FROM employee_assignments a JOIN sites s ON s.id=a.site_id LEFT JOIN org_masters dp ON dp.id=a.department_id LEFT JOIN org_masters dg ON dg.id=a.designation_id LEFT JOIN org_masters cc ON cc.id=a.cost_centre_id WHERE a.employee_id=? AND a.company_id=? ORDER BY a.effective_from DESC',[id,c]),
      db.query('SELECT u.username FROM employee_accounts x JOIN users u ON u.id=x.user_id WHERE x.employee_id=? AND x.company_id=?',[id,c]),
      db.query('SELECT m.id,m.display_name FROM reporting_lines r JOIN employees m ON m.id=r.manager_employee_id WHERE r.employee_id=? AND r.company_id=?',[id,c]),
      db.query('SELECT COUNT(*) AS count FROM reporting_lines r JOIN employees x ON x.id=r.employee_id WHERE r.manager_employee_id=? AND r.company_id=? AND x.status=?',[id,c,'Active'])
    ]);
    res.json({employee:e[0],employments,assignments,account:account[0]?.username||null,manager:manager[0]||null,directReports:Number(reports[0]?.count||0)});
  }));
  // Effective-dated transfer: closes the current assignment the day before and opens a new one. History is never rewritten.
  app.post('/api/employees/:id/transfer',auth,can('people.write'),wrap(async(req,res)=>{
    const d=z.object({effectiveFrom:isoDate,siteId:z.string().uuid(),departmentId:optId,designationId:optId,costCentreId:optId}).parse(req.body);
    await db.transaction(async q=>{
      const c=req.user.company_id,emp=await q('SELECT id FROM employees WHERE id=? AND company_id=? AND status=?',[req.params.id,c,'Active']);if(!emp.length)throw fail('Active employee not found.',404);
      await checkRefs(q,c,d);
      const open=await q('SELECT em.id AS employment_id,em.start_date,a.id,a.effective_from FROM employments em JOIN employee_assignments a ON a.employment_id=em.id AND a.effective_to IS NULL WHERE em.employee_id=? AND em.company_id=? AND em.end_date IS NULL',[req.params.id,c]);
      if(!open.length)throw fail('No open employment for this employee.',409);
      if(d.effectiveFrom<=open[0].effective_from)throw fail(`Transfer date must be after the current assignment start (${open[0].effective_from}).`,400);
      await q('UPDATE employee_assignments SET effective_to=? WHERE id=?',[dayBefore(d.effectiveFrom),open[0].id]);
      await q('INSERT INTO employee_assignments(id,company_id,employee_id,employment_id,effective_from,site_id,department_id,designation_id,cost_centre_id,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',[randomUUID(),c,req.params.id,open[0].employment_id,d.effectiveFrom,d.siteId,d.departmentId||null,d.designationId||null,d.costCentreId||null,new Date().toISOString(),req.user.id]);
      await audit(q,req.user,'employee.transferred',req.params.id);
    });
    res.status(204).end();
  }));
  // Separation ends eligibility and self-service access from the last working day. Punches, leave and history are kept.
  app.post('/api/employees/:id/separate',auth,can('people.write'),wrap(async(req,res)=>{
    const d=z.object({lastWorkingDate:isoDate,reason:text(1,500)}).parse(req.body);
    if(d.lastWorkingDate>today())throw fail('Future-dated separations need the scheduled-job service, which is not available yet. Record it on or after the last working day.',400);
    await db.transaction(async q=>{
      const c=req.user.company_id,open=await q('SELECT em.id,em.start_date FROM employments em JOIN employees e ON e.id=em.employee_id WHERE em.employee_id=? AND em.company_id=? AND em.end_date IS NULL AND e.status=?',[req.params.id,c,'Active']);
      if(!open.length)throw fail('Active employment not found.',404);
      if(d.lastWorkingDate<open[0].start_date)throw fail('Last working day is before the employment start.',400);
      const reports=await q('SELECT r.employee_id FROM reporting_lines r JOIN employees x ON x.id=r.employee_id WHERE r.manager_employee_id=? AND r.company_id=? AND x.status=?',[req.params.id,c,'Active']);
      if(reports.length)throw fail(`Reassign ${reports.length} direct report(s) before separating this manager.`,409);
      await q('UPDATE employments SET end_date=?,end_reason=? WHERE id=?',[d.lastWorkingDate,d.reason,open[0].id]);
      await q('UPDATE employee_assignments SET effective_to=? WHERE employment_id=? AND effective_to IS NULL',[d.lastWorkingDate,open[0].id]);
      await q('UPDATE employees SET status=? WHERE id=? AND company_id=?',['Separated',req.params.id,c]);
      await audit(q,req.user,'employee.separated',req.params.id);
    });
    res.status(204).end();
  }));
  // Rehire opens a new employment span for the same person; it never duplicates the employee record.
  app.post('/api/employees/:id/rehire',auth,can('people.write'),wrap(async(req,res)=>{
    const d=z.object({hireDate:isoDate,siteId:z.string().uuid(),departmentId:optId,designationId:optId,costCentreId:optId,employmentTypeId:optId}).parse(req.body);
    await db.transaction(async q=>{
      const c=req.user.company_id,e=await q('SELECT status FROM employees WHERE id=? AND company_id=?',[req.params.id,c]);if(!e.length)throw fail('Employee not found.',404);if(e[0].status==='Active')throw fail('Employee is already active.',409);
      const last=await q('SELECT MAX(end_date) AS last FROM employments WHERE employee_id=? AND company_id=?',[req.params.id,c]);if(last[0]?.last&&d.hireDate<=last[0].last)throw fail(`Rehire date must be after the previous last working day (${last[0].last}).`,400);
      await createEmployment(q,req.user,req.params.id,d);
      await q('UPDATE employees SET status=? WHERE id=? AND company_id=?',['Active',req.params.id,c]);
      await audit(q,req.user,'employee.rehired',req.params.id);
    });
    res.status(204).end();
  }));

  // Organization display defaults. Any signed-in user may read them; only settings.org may change them.
  const appearance=z.object({theme:z.enum(['light','dark','system']).optional(),palette:z.string().regex(/^[a-z-]{1,24}$/).optional(),density:z.enum(['compact','comfortable']).optional(),pageSize:z.union([z.literal(10),z.literal(25),z.literal(50),z.literal(100)]).optional(),numberFormat:z.enum(['indian','international']).optional(),highlightExceptions:z.boolean().optional(),sidebarCollapsed:z.boolean().optional()}).strict();
  app.get('/api/org/settings',auth,wrap(async(req,res)=>{const rows=await db.query('SELECT data,updated_at FROM company_settings WHERE company_id=?',[req.user.company_id]);let data={};try{data=rows.length?JSON.parse(rows[0].data):{}}catch{}res.json({appearance:data.appearance||{},updatedAt:rows[0]?.updated_at||null})}));
  app.put('/api/org/settings/appearance',auth,can('settings.org'),wrap(async(req,res)=>{
    const d=appearance.parse(req.body),now=new Date().toISOString();
    await db.transaction(async q=>{const rows=await q('SELECT data FROM company_settings WHERE company_id=?',[req.user.company_id]);let data={};try{data=rows.length?JSON.parse(rows[0].data):{}}catch{}data.appearance=d;
      if(rows.length)await q('UPDATE company_settings SET data=?,updated_at=?,updated_by=? WHERE company_id=?',[JSON.stringify(data),now,req.user.id,req.user.company_id]);else await q('INSERT INTO company_settings(company_id,data,updated_at,updated_by) VALUES(?,?,?,?)',[req.user.company_id,JSON.stringify(data),now,req.user.id]);
      await audit(q,req.user,'settings.appearance_updated',req.user.company_id)});
    res.status(204).end();
  }));
}
