import {requestScopedDb} from './db-scoped-view.js';
import {expireSharedSessions} from './auth-session-scope.js';
import {approvalTeamPredicate} from './modules/attendance/approvalTeamScope.js';
import {assertLeavePeriodOpen} from './modules/attendance/onBehalfPeriodGuard.js';
import {employeeWeeklyOffByDate} from './modules/onboarding/siteWeeklyOff.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { hashPassword, validatePassword, verifyPassword } from './security.js';
import { calculateLeaveDays } from './domain/leave.js';
import { debitTrackedBalance, checkRequestType } from './leave-balances.js';
import { evaluatePunchGeofence } from './field-kiosk.js';
import { getEffectiveManagerEmployeeIds } from './security-governance.js';
import { getWorkflowRule } from './enterprise-ops.js';
import { triggerTransactionalEvent } from './analytics-alerts.js';
import { recordAttendancePunch } from './modules/attendance/punchService.js';
import {neutralizeCsvCell} from '../shared/imports/csvUtils.js';
const text=(min,max)=>z.string().trim().min(min).max(max);
const fail=(message,status)=>Object.assign(new Error(message),{status});

export function registerSelfService(app,{db,auth,can,wrap,audit}) {
  const linked=async(q,user)=>{const rows=await q('SELECT e.id,e.display_name,e.employee_number FROM employee_accounts a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.user_id=? AND a.company_id=? AND e.status=?',[user.id,user.company_id,'Active']);if(!rows.length)throw fail('No active employee is linked to this account.',403);return rows[0]};
  const manager=(req,res,next)=>req.user.roles.includes('manager')?next():res.status(403).json({error:'Manager access required.'});
  app.get('/api/access/accounts',auth,can('access.employees','access.admins'),wrap(async(req,res)=>res.json(await requestScopedDb(db,req.user).query('SELECT u.id,u.username,u.display_name,u.role,a.employee_id FROM users u LEFT JOIN employee_accounts a ON a.user_id=u.id AND a.company_id=u.company_id WHERE u.company_id=? ORDER BY u.display_name',[req.user.company_id]))));
  app.get('/api/access/directory/paged',auth,can('access.employees','access.admins'),wrap(async(req,res)=>{
    const d=z.object({page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25),search:z.string().trim().max(120).default(''),filter:z.enum(['all','no_login','managers','no_manager']).default('all'),export:z.enum(['true','false']).default('false')}).parse(req.query);
    const c=req.user.company_id,args=[c],where=["e.company_id=?","e.status='Active'"];
    const manager="(u.id IS NOT NULL AND (u.role='manager' OR EXISTS (SELECT 1 FROM role_assignments gr WHERE gr.company_id=e.company_id AND gr.user_id=u.id AND gr.role='manager')))";
    if(d.filter==='no_login')where.push('u.id IS NULL');
    if(d.filter==='no_manager')where.push('rl.manager_employee_id IS NULL');
    if(d.filter==='managers')where.push(manager);
    if(d.search){where.push('(LOWER(e.display_name) LIKE ? OR LOWER(e.employee_number) LIKE ? OR LOWER(u.username) LIKE ? OR LOWER(m.display_name) LIKE ?)');args.push(...Array(4).fill(`%${d.search.toLowerCase()}%`))}
    const from=`FROM employees e LEFT JOIN employee_accounts ea ON ea.employee_id=e.id AND ea.company_id=e.company_id LEFT JOIN users u ON u.id=ea.user_id AND u.company_id=e.company_id LEFT JOIN user_mfa mfa ON mfa.user_id=u.id LEFT JOIN reporting_lines rl ON rl.employee_id=e.id AND rl.company_id=e.company_id LEFT JOIN employees m ON m.id=rl.manager_employee_id AND m.company_id=e.company_id WHERE ${where.join(' AND ')}`;
    const total=Number((await requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS n ${from}`,args))[0].n);
    const fields=`e.id,e.employee_number,e.display_name,e.email,e.status,u.id AS user_id,u.username,u.role AS base_role,u.mfa_policy,COALESCE(mfa.enabled,0) AS mfa_enabled,rl.manager_employee_id,m.display_name AS manager_name,m.employee_number AS manager_number,CASE WHEN ${manager} THEN 1 ELSE 0 END AS is_manager,(SELECT COUNT(*) FROM reporting_lines dr JOIN employees de ON de.id=dr.employee_id AND de.company_id=dr.company_id WHERE dr.company_id=e.company_id AND dr.manager_employee_id=e.id AND de.status='Active') AS report_count`;
    const fetchPage=(size,offset)=>requestScopedDb(db,req.user).query(`SELECT ${fields} ${from} ORDER BY e.display_name,e.id LIMIT ? OFFSET ?`,[...args,size,offset]);
    if(d.export==='true'){
      if(total>10000)throw fail('Account export is too large; narrow the filters.',422);
      const rows=[['Employee Code','Employee Name','Email','Username','Access Level','2FA Status','2FA Policy','Reporting Manager']];
      for(let offset=0;offset<total;offset+=100){for(const e of await fetchPage(100,offset))rows.push([e.employee_number,e.display_name,e.email||'',e.username||'No login',e.user_id?(e.is_manager?'Manager':'Employee'):'—',e.user_id?(e.mfa_enabled?'Enabled':'Off'):'—',e.user_id?(e.mfa_policy||'inherit'):'—',e.manager_name||'Unassigned']);}
      return res.type('text/csv').attachment('employee-accounts.csv').send(rows.map(row=>row.map(neutralizeCsvCell).join(',')).join('\r\n')+'\r\n');
    }
    const items=await fetchPage(d.pageSize,(d.page-1)*d.pageSize);
    res.json({items:items.map(e=>({...e,is_manager:Boolean(e.is_manager),mfa_enabled:Boolean(e.mfa_enabled),mfa_policy:e.mfa_policy||'inherit'})),total,page:d.page,pageSize:d.pageSize,totalPages:Math.ceil(total/d.pageSize),hasMore:d.page*d.pageSize<total});
  }));
  app.get('/api/access/directory/meta',auth,can('access.employees','access.admins'),wrap(async(req,res)=>{
    const c=req.user.company_id,manager="(u.id IS NOT NULL AND (u.role='manager' OR EXISTS (SELECT 1 FROM role_assignments gr WHERE gr.company_id=e.company_id AND gr.user_id=u.id AND gr.role='manager')))";
    const base="FROM employees e LEFT JOIN employee_accounts ea ON ea.employee_id=e.id AND ea.company_id=e.company_id LEFT JOIN users u ON u.id=ea.user_id AND u.company_id=e.company_id LEFT JOIN reporting_lines rl ON rl.employee_id=e.id AND rl.company_id=e.company_id WHERE e.company_id=? AND e.status='Active'";
    const counts=await Promise.all(['',' AND u.id IS NOT NULL',` AND ${manager}`,' AND rl.manager_employee_id IS NULL'].map(extra=>requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS n ${base}${extra}`,[c])));
    const unlinked=(await requestScopedDb(db,req.user).query('SELECT COUNT(*) AS n FROM users u LEFT JOIN employee_accounts a ON a.user_id=u.id AND a.company_id=u.company_id WHERE u.company_id=? AND a.employee_id IS NULL',[c]))[0];
    const outgoing=(await requestScopedDb(db,req.user).query("SELECT COUNT(DISTINCT r.manager_employee_id) AS n FROM reporting_lines r JOIN employees child ON child.id=r.employee_id AND child.company_id=r.company_id WHERE r.company_id=? AND child.status='Active'",[c]))[0];
    res.json({summary:{total:Number(counts[0][0].n),logins:Number(counts[1][0].n),managers:Number(counts[2][0].n),noManager:Number(counts[3][0].n),unlinked:Number(unlinked.n),outgoing:Number(outgoing.n)}});
  }));
  app.get('/api/access/directory/options',auth,can('access.employees','access.admins'),wrap(async(req,res)=>{
    const d=z.object({kind:z.enum(['managers','outgoing','unlinked']),page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25),search:z.string().trim().max(120).default('')}).parse(req.query),c=req.user.company_id,args=[c];
    let from,fields,order;
    if(d.kind==='unlinked'){
      from='FROM users u LEFT JOIN employee_accounts a ON a.user_id=u.id AND a.company_id=u.company_id WHERE u.company_id=? AND a.employee_id IS NULL';fields="u.id,u.display_name,u.username AS detail";order='u.display_name,u.id';
      if(d.search){from+=' AND (LOWER(u.display_name) LIKE ? OR LOWER(u.username) LIKE ?)';args.push(...Array(2).fill(`%${d.search.toLowerCase()}%`))}
    }else{
      from="FROM employees e WHERE e.company_id=?"+(d.kind==='managers'?" AND e.status='Active'":"");fields='e.id,e.display_name,e.employee_number AS detail';order='e.display_name,e.id';
      from+=d.kind==='managers'?" AND EXISTS (SELECT 1 FROM employee_accounts ea JOIN users u ON u.id=ea.user_id AND u.company_id=ea.company_id WHERE ea.company_id=e.company_id AND ea.employee_id=e.id AND (u.role='manager' OR EXISTS (SELECT 1 FROM role_assignments gr WHERE gr.company_id=e.company_id AND gr.user_id=u.id AND gr.role='manager')))":" AND EXISTS (SELECT 1 FROM reporting_lines r JOIN employees child ON child.id=r.employee_id AND child.company_id=r.company_id WHERE r.company_id=e.company_id AND r.manager_employee_id=e.id AND child.status='Active')";
      if(d.search){from+=' AND (LOWER(e.display_name) LIKE ? OR LOWER(e.employee_number) LIKE ?)';args.push(...Array(2).fill(`%${d.search.toLowerCase()}%`))}
    }
    const total=Number((await requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS n ${from}`,args))[0].n),items=await requestScopedDb(db,req.user).query(`SELECT ${fields} ${from} ORDER BY ${order} LIMIT ? OFFSET ?`,[...args,d.pageSize,(d.page-1)*d.pageSize]);
    res.json({items,total,page:d.page,pageSize:d.pageSize,hasMore:d.page*d.pageSize<total});
  }));
  app.get('/api/access/directory',auth,can('access.employees','access.admins'),wrap(async(req,res)=>{
    const emps=await requestScopedDb(db,req.user).query(`SELECT e.id,e.employee_number,e.display_name,e.email,e.status,
      u.id AS user_id,u.username,u.role AS base_role,u.mfa_policy,COALESCE(mfa.enabled,0) AS mfa_enabled,
      rl.manager_employee_id,m.display_name AS manager_name,m.employee_number AS manager_number
      FROM employees e
      LEFT JOIN employee_accounts ea ON ea.employee_id=e.id AND ea.company_id=e.company_id
      LEFT JOIN users u ON u.id=ea.user_id AND u.company_id=e.company_id
      LEFT JOIN user_mfa mfa ON mfa.user_id=u.id
      LEFT JOIN reporting_lines rl ON rl.employee_id=e.id AND rl.company_id=e.company_id
      LEFT JOIN employees m ON m.id=rl.manager_employee_id AND m.company_id=e.company_id
      WHERE e.company_id=? AND e.status='Active' ORDER BY e.display_name`,[req.user.company_id]);
    const mgrGrants=await requestScopedDb(db,req.user).query('SELECT user_id FROM role_assignments WHERE company_id=? AND role=?',[req.user.company_id,'manager']);
    const mgrSet=new Set(mgrGrants.map(g=>g.user_id));
    const unlinkedAccounts=await requestScopedDb(db,req.user).query('SELECT u.id,u.username,u.display_name,u.role FROM users u LEFT JOIN employee_accounts a ON a.user_id=u.id AND a.company_id=u.company_id WHERE u.company_id=? AND a.employee_id IS NULL ORDER BY u.display_name',[req.user.company_id]);
    res.json({
      employees:emps.map(e=>({...e,mfa_enabled:Boolean(e.mfa_enabled),mfa_policy:e.mfa_policy||'inherit',is_manager:Boolean(e.user_id&&(e.base_role==='manager'||mgrSet.has(e.user_id)))})),
      unlinkedAccounts
    });
  }));
  app.post('/api/access/link',auth,can('access.employees'),wrap(async(req,res)=>{const d=z.object({userId:z.string().uuid(),employeeId:z.string().uuid()}).parse(req.body);await db.scopedTransaction(req.user,async q=>{const u=await q('SELECT id FROM users WHERE id=? AND company_id=?',[d.userId,req.user.company_id]),e=await q('SELECT id FROM employees WHERE id=? AND company_id=? AND status=?',[d.employeeId,req.user.company_id,'Active']);if(!u.length||!e.length)throw fail('Account or employee not found.',404);await q('INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)',[d.userId,req.user.company_id,d.employeeId]);await audit(q,req.user,'account.employee_linked',d.userId)});res.status(204).end()}));
  app.post('/api/access/manager-role',auth,can('access.employees'),wrap(async(req,res)=>{const d=z.object({userId:z.string().uuid()}).parse(req.body);await db.scopedTransaction(req.user,async q=>{const rows=await q('SELECT u.id,u.role FROM users u JOIN employee_accounts a ON a.user_id=u.id AND a.company_id=u.company_id JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE u.id=? AND u.company_id=? AND e.status=?',[d.userId,req.user.company_id,'Active']);if(!rows.length)throw fail('An account linked to an active employee is required.',404);const grants=await q('SELECT role FROM role_assignments WHERE user_id=? AND company_id=? AND role=?',[d.userId,req.user.company_id,'manager']);if(rows[0].role!=='manager'&&!grants.length){await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),d.userId,req.user.company_id,'manager',new Date().toISOString(),req.user.id]);await audit(q,req.user,'account.manager_granted',d.userId)}});res.status(204).end()}));
  app.post('/api/access/manager-revoke',auth,can('access.employees'),wrap(async(req,res)=>{const d=z.object({userId:z.string().uuid()}).parse(req.body);await db.scopedTransaction(req.user,async q=>{const rows=await q('SELECT role FROM users WHERE id=? AND company_id=?',[d.userId,req.user.company_id]);if(!rows.length)throw fail('Account not found.',404);if(db.singleIdentityRouting){await q('EXEC dbo.inattend_single_identity_revoke_manager ?,?,?,?',[req.sessionTokenHash,req.user.id,req.user.company_id,d.userId])}else if(db.provider==='mssql'){await q('EXEC dbo.inattend_scoped_revoke_user_role_grant ?, ?, ?',[d.userId,req.user.company_id,'manager']);await q('EXEC dbo.inattend_scoped_revoke_role_assignment ?, ?, ?',[d.userId,req.user.company_id,'manager'])}else{await q('DELETE FROM user_role_grants WHERE user_id=? AND company_id=? AND role=?',[d.userId,req.user.company_id,'manager']);await q('DELETE FROM role_assignments WHERE user_id=? AND company_id=? AND role=?',[d.userId,req.user.company_id,'manager'])}if(rows[0].role==='manager')await q('UPDATE users SET role=? WHERE id=? AND company_id=?',['employee',d.userId,req.user.company_id]);await audit(q,req.user,'account.manager_revoked',d.userId)});res.status(204).end()}));
  app.post('/api/employee-accounts',auth,can('access.employees'),wrap(async(req,res)=>{
    const d=z.object({
      employeeId:z.string().uuid(),
      username:text(3,100),
      password:z.string().refine(validatePassword,'Password does not meet requirements.'),
      role:z.enum(['employee','manager']),
      notifyHr:z.boolean().optional().default(true),
      notifyManager:z.boolean().optional().default(true),
      notifyEmployee:z.boolean().optional().default(true),
      managerEmployeeId:z.string().uuid().optional().nullable()
    }).parse(req.body);
    const id=randomUUID();
    const uname=d.username.toLowerCase();
    let empMeta=null;
    let hrEmails=[];
    let managerMeta=null;
    await db.scopedTransaction(req.user,async q=>{
      const c=req.user.company_id;
      const e=await q(
        `SELECT e.display_name,e.email,e.employee_number,s.name AS site_name,dp.name AS department_name
         FROM employees e
         LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_to IS NULL
         LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id
         LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=e.company_id
         WHERE e.id=? AND e.company_id=? AND e.status IN ('Active','Preboarding') LIMIT 1`,
        [d.employeeId,c]
      );
      if(!e.length)throw fail('Employee not found.',404);
      empMeta=e[0];
      await q('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[id,c,uname,e[0].display_name,hashPassword(d.password),d.role]);
      await q('INSERT INTO employee_accounts(user_id,company_id,employee_id) VALUES(?,?,?)',[id,c,d.employeeId]);
      if(d.notifyHr){
        const comp=await q('SELECT contact_email FROM companies WHERE id=?',[c]);
        if(comp[0]?.contact_email)hrEmails.push(String(comp[0].contact_email).trim());
        const hrUsers=await q(
          `SELECT DISTINCT e2.email FROM users u
           JOIN employee_accounts ea ON ea.user_id=u.id AND ea.company_id=u.company_id
           JOIN employees e2 ON e2.id=ea.employee_id AND e2.company_id=u.company_id AND e2.status='Active'
           LEFT JOIN role_assignments ra ON ra.user_id=u.id AND ra.company_id=u.company_id
           WHERE u.company_id=? AND (u.role IN ('hr_admin','admin') OR ra.role IN ('hr_admin','admin')) AND e2.email IS NOT NULL`,
          [c]
        );
        for(const h of hrUsers)if(h.email)hrEmails.push(String(h.email).trim());
      }
      if(d.notifyManager){
        let mgrId=d.managerEmployeeId||null;
        if(!mgrId){
          const rl=await q('SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[c,d.employeeId]);
          mgrId=rl[0]?.manager_employee_id||null;
        }
        if(mgrId){
          const mgr=await q('SELECT display_name,email,employee_number FROM employees WHERE id=? AND company_id=? AND status=?',[mgrId,c,'Active']);
          if(mgr.length)managerMeta=mgr[0];
        }
      }
      await audit(q,req.user,'account.created',id);
    });
    const notifiedSet=new Set();
    const notifiedGroups=[];
    if(d.notifyEmployee&&empMeta?.email){notifiedSet.add(String(empMeta.email).trim().toLowerCase());notifiedGroups.push('Employee');}
    if(d.notifyHr&&hrEmails.length){
      for(const em of hrEmails)if(em)notifiedSet.add(em.toLowerCase());
      notifiedGroups.push('HR');
    }
    if(d.notifyManager&&managerMeta?.email){
      notifiedSet.add(String(managerMeta.email).trim().toLowerCase());
      notifiedGroups.push(`Manager (${managerMeta.display_name})`);
    }
    const notifiedRecipients=[...notifiedSet];
    if(empMeta&&(d.notifyEmployee||d.notifyHr||d.notifyManager)){
      const siteDept=[empMeta.site_name,empMeta.department_name].filter(Boolean).join(' · ');
      const mgrLine=managerMeta?` Reporting manager: ${managerMeta.display_name} (${managerMeta.employee_number}).`:'';
      const targetLine=notifiedGroups.length?` Notified: ${notifiedGroups.join(', ')}.`:'';
      triggerTransactionalEvent(requestScopedDb(db,req.user),req.user.company_id,'onboarding_welcome',{
        subject:`Onboarding & Login Ready — ${empMeta.display_name} (${empMeta.employee_number})`,
        summary:`Self-service account provisioned for ${empMeta.display_name} (${empMeta.employee_number}${siteDept?` · ${siteDept}`:''}) with username "${uname}" and role "${d.role}".${mgrLine}${targetLine} Share the temporary password securely via HR handover and prompt a password change on first sign-in.`,
        recipientEmail:notifiedRecipients.length?notifiedRecipients.join(', '):undefined,
        payload:{
          employeeId:d.employeeId,
          employeeNumber:empMeta.employee_number,
          displayName:empMeta.display_name,
          username:uname,
          role:d.role,
          site:empMeta.site_name||null,
          department:empMeta.department_name||null,
          managerName:managerMeta?.display_name||null,
          notifyHr:d.notifyHr,
          notifyManager:d.notifyManager,
          notifyEmployee:d.notifyEmployee,
          notifiedRecipients
        }
      }).catch(()=>{});
    }
    res.status(201).json({id,notifiedRecipients,notifiedGroups});
  }));
  app.put('/api/reporting-lines',auth,can('access.employees'),wrap(async(req,res)=>{const d=z.object({employeeId:z.string().uuid(),managerEmployeeId:z.string().uuid()}).parse(req.body);if(d.employeeId===d.managerEmployeeId)throw fail('An employee cannot manage themselves.',400);await db.scopedTransaction(req.user,async q=>{const employees=await q('SELECT id FROM employees WHERE company_id=? AND status=? AND (id=? OR id=?)',[req.user.company_id,'Active',d.employeeId,d.managerEmployeeId]);if(employees.length!==2)throw fail('Employee or manager not found.',404);const managerAccount=await q('SELECT u.id FROM employee_accounts a JOIN users u ON u.id=a.user_id AND u.company_id=a.company_id LEFT JOIN role_assignments g ON g.user_id=u.id AND g.company_id=a.company_id AND g.role=? WHERE a.company_id=? AND a.employee_id=? AND (u.role=? OR g.role=?)',['manager',req.user.company_id,d.managerEmployeeId,'manager','manager']);if(!managerAccount.length)throw fail('Manager needs a manager account.',400);const existing=await q('SELECT employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[req.user.company_id,d.employeeId]);if(existing.length)await q('UPDATE reporting_lines SET manager_employee_id=? WHERE company_id=? AND employee_id=?',[d.managerEmployeeId,req.user.company_id,d.employeeId]);else await q('INSERT INTO reporting_lines(employee_id,company_id,manager_employee_id) VALUES(?,?,?)',[d.employeeId,req.user.company_id,d.managerEmployeeId]);await audit(q,req.user,'reporting_line.updated',d.employeeId)});res.status(204).end()}));
  app.get('/api/self',auth,wrap(async(req,res)=>{const employee=await linked(requestScopedDb(db,req.user).query,req.user);const sites=await requestScopedDb(db,req.user).query('SELECT a.effective_from,a.effective_to,s.id,s.code,s.name,s.time_zone,s.latitude,s.longitude,s.geofence_radius_m,s.require_selfie,s.require_geofence,s.address,s.city FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=? ORDER BY a.effective_from DESC',[req.user.company_id,employee.id]);res.json({employee,role:req.user.role,sites})}));
  app.get('/api/self/punches',auth,wrap(async(req,res)=>{const e=await linked(requestScopedDb(db,req.user).query,req.user);res.json(await requestScopedDb(db,req.user).query('SELECT id,occurred_at,attendance_date,direction,source,capture_method,work_mode,geofence_status,distance_m,outside_geofence_m,gps_accuracy_m,is_mock_location,review_status,review_flags_json,offline_queued,synced_at,location_note,CASE WHEN selfie_object_key IS NOT NULL OR selfie_data IS NOT NULL THEN 1 ELSE 0 END AS has_selfie FROM punches WHERE company_id=? AND employee_id=? ORDER BY occurred_at DESC LIMIT 100',[req.user.company_id,e.id]))}));
  app.post('/api/self/punches',auth,wrap(async(req,res)=>{const d=z.object({direction:z.enum(['IN','OUT']),workMode:z.enum(['Site','WFH','Office','Duty','Field']).optional(),latitude:z.number().min(-90).max(90).optional(),longitude:z.number().min(-180).max(180).optional(),accuracyM:z.number().min(0).max(50000).optional(),deviceId:z.string().trim().max(128).optional().nullable(),isMockLocation:z.boolean().optional().default(false),captureMethod:z.enum(['MOBILE_GPS','WEB','ROTATING_QR','BIOMETRIC','KIOSK']).optional().default('WEB'),selfieData:z.string().max(160000).optional().nullable(),locationNote:z.string().trim().max(240).optional().nullable()}).parse(req.body);let result;await db.scopedTransaction(req.user,async q=>{const e=await linked(q,req.user);result=await recordAttendancePunch({q,req,audit,employeeId:e.id,input:d,endpoint:'/api/self/punches',source:d.captureMethod==='MOBILE_GPS'?'Mobile':'Web',captureMethod:d.captureMethod})});res.status(result.status).json(result.body)}));
  app.get('/api/self/leave',auth,wrap(async(req,res)=>{const e=await linked(requestScopedDb(db,req.user).query,req.user);res.json(await requestScopedDb(db,req.user).query('SELECT r.id,r.start_date,r.end_date,r.leave_days,r.reason,r.status,r.approval_stage,r.requires_l2,r.l1_approved_at,r.escalated_at,r.decision_reason,r.submitted_at,r.decided_at,r.leave_type_id,t.name AS leave_type FROM leave_requests r LEFT JOIN leave_types t ON t.id=r.leave_type_id WHERE r.company_id=? AND r.employee_id=? ORDER BY r.submitted_at DESC LIMIT 500',[req.user.company_id,e.id]))}));
  app.post('/api/self/leave',auth,wrap(async(req,res)=>{const d=z.object({from:z.string(),to:z.string(),reason:text(1,500),leaveTypeId:z.string().uuid().optional().or(z.literal('').transform(()=>undefined))}).parse(req.body),id=randomUUID();let requiresL2=0;await db.scopedTransaction(req.user,async q=>{await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);const e=await linked(q,req.user);const reporting=await q('SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[req.user.company_id,e.id]);if(!reporting.length)throw fail('No reporting manager is assigned.',400);await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);const calendars=await q('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?',[req.user.company_id]);if(!calendars.length)throw fail('Leave calendar is not configured.',400);const holidays=await q('SELECT holiday_date FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=?',[req.user.company_id,d.from,d.to]);const optional=await q('SELECT h.holiday_date,h.category FROM optional_holidays h JOIN holiday_requests r ON r.holiday_id=h.id AND r.company_id=h.company_id WHERE r.company_id=? AND r.employee_id=? AND r.status=? AND h.holiday_date>=? AND h.holiday_date<=?',[req.user.company_id,e.id,'Approved',d.from,d.to]);const config={from:d.from,to:d.to,weeklyOffDays:JSON.parse(calendars[0].weekly_off_days),holidays:[...holidays.map(x=>({date:x.holiday_date,type:'mandatory'})),...optional.map(x=>({date:x.holiday_date,type:x.category,approvedForEmployee:true}))]};config.weeklyOffByDate=await employeeWeeklyOffByDate(q,req.user.company_id,e.id,d.from,d.to);let calc;try{calc=calculateLeaveDays(config)}catch(error){throw fail(error.message,400)}if(!calc.leaveDays)throw fail('The period contains no leave days.',400);if(d.from.slice(0,4)!==d.to.slice(0,4))throw fail('Split leave that crosses the leave year into two requests.',400);const typeId=await checkRequestType(q,req.user,e.id,d.leaveTypeId,calc.leaveDays,d);const rule=await getWorkflowRule(q,req.user.company_id,'leave');requiresL2=rule.enabled&&calc.leaveDays>Number(rule.threshold_value||5)?1:0;await q('INSERT INTO leave_requests(id,company_id,employee_id,start_date,end_date,leave_days,reason,calendar_snapshot,status,approval_stage,requires_l2,submitted_by,submitted_at,leave_type_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[id,req.user.company_id,e.id,d.from,d.to,calc.leaveDays,d.reason,JSON.stringify({config,days:calc.days}),'Pending','L1',requiresL2,req.user.id,new Date().toISOString(),typeId]);await audit(q,req.user,'leave.requested',id)});res.status(201).json({id,requiresL2:Boolean(requiresL2)})}));
  app.get('/api/team/leave/paged',auth,manager,wrap(async(req,res)=>{
    const d=z.object({page:z.coerce.number().int().min(1).default(1),pageSize:z.coerce.number().int().min(1).max(100).default(25),status:z.enum(['All','Pending','Approved','Rejected']).default('Pending'),export:z.enum(['true','false']).default('false')}).parse(req.query),c=req.user.company_id;
    const result=await db.scopedTransaction(req.user,async q=>{
    const e=await linked(q,req.user),scope=await approvalTeamPredicate(q,c,e.id,'r.employee_id','r.company_id');
    const args=[c],status=d.status==='All'?'':' AND r.status=?';if(status)args.push(d.status);
    const from=`FROM leave_requests r JOIN employees p ON p.id=r.employee_id AND p.company_id=r.company_id LEFT JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id WHERE r.company_id=? AND ${scope} AND p.status='Active'${status}`;
    const total=Number((await q(`SELECT COUNT(*) AS n ${from}`,args))[0].n),fetchPage=(size,offset)=>q(`SELECT r.id,r.employee_id,p.display_name,r.start_date,r.end_date,r.leave_days,r.reason,r.status,r.approval_stage,r.requires_l2,r.decision_reason,t.name AS leave_type ${from} ORDER BY r.submitted_at DESC,r.id DESC LIMIT ? OFFSET ?`,[...args,size,offset]);
    if(d.export==='true'){if(total>10000)throw fail('Leave export is too large; narrow the filters.',422);const rows=[['Employee','Leave Type','Start Date','End Date','Days','Reason','Status','Decision Note']];for(let offset=0;offset<total;offset+=100)for(const row of await fetchPage(100,offset))rows.push([row.display_name,row.leave_type||'General',row.start_date,row.end_date,row.leave_days,row.reason,row.status,row.decision_reason]);return {csv:rows.map(row=>row.map(neutralizeCsvCell).join(',')).join('\r\n')+'\r\n'};}
    const items=await fetchPage(d.pageSize,(d.page-1)*d.pageSize);return {items,total,page:d.page,pageSize:d.pageSize,totalPages:Math.ceil(total/d.pageSize),hasMore:d.page*d.pageSize<total};
    });
    if('csv' in result)return res.type('text/csv').attachment('team-leave-approvals.csv').send(result.csv);
    res.json(result);
  }));
  app.get('/api/team/leave',auth,manager,wrap(async(req,res)=>{const rows=await db.scopedTransaction(req.user,async q=>{const e=await linked(q,req.user);const scope=await approvalTeamPredicate(q,req.user.company_id,e.id,'r.employee_id','r.company_id');return q(`SELECT r.id,r.employee_id,p.display_name,r.start_date,r.end_date,r.leave_days,r.reason,r.status,r.approval_stage,r.requires_l2,r.l1_approved_at,r.escalated_at,r.decision_reason,t.name AS leave_type,l.manager_employee_id FROM leave_requests r LEFT JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id JOIN reporting_lines l ON l.employee_id=r.employee_id AND l.company_id=r.company_id JOIN employees p ON p.id=r.employee_id AND p.company_id=r.company_id WHERE ${scope} AND r.company_id=? AND p.status=? ORDER BY r.submitted_at DESC LIMIT 500`,[req.user.company_id,'Active'])});res.json(rows)}));
  app.get('/api/team/upcoming-leave',auth,manager,wrap(async(req,res)=>{
    const e=await linked(requestScopedDb(db,req.user).query,req.user),c=req.user.company_id,today=new Date().toISOString().slice(0,10);
    const until=new Date(Date.parse(today+'T00:00:00Z')+30*86400000).toISOString().slice(0,10);
    const scope=await approvalTeamPredicate(requestScopedDb(db,req.user).query,c,e.id,'r.employee_id','r.company_id');
    const rows=await requestScopedDb(db,req.user).query(`SELECT r.id,r.employee_id,p.display_name,r.start_date,r.end_date,t.code AS leave_code FROM leave_requests r JOIN employees p ON p.id=r.employee_id AND p.company_id=r.company_id LEFT JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id WHERE r.company_id=? AND ${scope} AND p.status='Active' AND r.status='Approved' AND r.end_date>=? AND r.start_date<=? ORDER BY r.start_date,r.id LIMIT 5`,[c,today,until]);
    const roots=new Set(await getEffectiveManagerEmployeeIds(requestScopedDb(db,req.user).query,c,e.id));
    for(const row of rows){let current=row.employee_id;const visited=new Set();row.scope='Extended';for(let depth=1;depth<=4&&!visited.has(current);depth++){visited.add(current);const parent=await requestScopedDb(db,req.user).query('SELECT manager_employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[c,current]);if(!parent.length)break;current=parent[0].manager_employee_id;if(current===e.id){row.scope=depth===1?'Direct':`L${depth}`;break}if(roots.has(current)){row.scope='Delegated';break}}}
    const holiday=await requestScopedDb(db,req.user).query('SELECT name,holiday_date FROM leave_holidays WHERE company_id=? AND holiday_date>=? ORDER BY holiday_date,id LIMIT 2',[c,today]);
    const site=await requestScopedDb(db,req.user).query('SELECT a.site_id,s.name AS site_name FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) ORDER BY a.effective_from DESC,a.id DESC LIMIT 1',[c,e.id,today,today]);
    const optional=await requestScopedDb(db,req.user).query('SELECT name,holiday_date,category,site_id FROM optional_holidays WHERE company_id=? AND holiday_date>=? AND (site_id IS NULL OR site_id=?) ORDER BY holiday_date,id LIMIT 2',[c,today,site[0]?.site_id||'']);
    const nextCompanyHoliday=holiday[0]||null,nextOptional=optional[0]||null;
    const holidays=[
      ...holiday.map(h=>({name:h.name,holiday_date:h.holiday_date,category:'company',siteName:null})),
      ...optional.map(h=>({name:h.name,holiday_date:h.holiday_date,category:h.category||'optional',siteName:h.site_id?site[0]?.site_name||null:null})),
    ].sort((a,b)=>a.holiday_date.localeCompare(b.holiday_date)).slice(0,2);
    const nextHoliday=nextCompanyHoliday&&(!nextOptional||nextCompanyHoliday.holiday_date<=nextOptional.holiday_date)?{...nextCompanyHoliday,category:'company',siteName:null}:nextOptional?{...nextOptional,siteName:nextOptional.site_id?site[0]?.site_name||null:null}:null;
    res.json({items:rows,nextCompanyHoliday,nextHoliday,holidays});
  }));
  app.get('/api/team/leave-balances',auth,manager,wrap(async(req,res)=>{
    const e=await linked(requestScopedDb(db,req.user).query,req.user),c=req.user.company_id,todayIso=new Date().toISOString().slice(0,10);
    const mgrIds=await getEffectiveManagerEmployeeIds(requestScopedDb(db,req.user).query,c,e.id);
    const marks=mgrIds.map(()=>'?').join(',');
    const members=await requestScopedDb(db,req.user).query(
      `SELECT DISTINCT p.id,p.employee_number,p.display_name
       FROM reporting_lines l
       JOIN employees p ON p.id=l.employee_id AND p.company_id=l.company_id
       WHERE l.manager_employee_id IN (${marks}) AND l.company_id=? AND p.status='Active'
       ORDER BY p.display_name`,
      [...mgrIds,c]
    );
    const [types,upcomingHolidays]=await Promise.all([
      requestScopedDb(db,req.user).query("SELECT id,code,name,paid,tracks_balance,annual_entitlement FROM leave_types WHERE company_id=? AND status='Active' ORDER BY name",[c]),
      requestScopedDb(db,req.user).query('SELECT id,holiday_date,name FROM leave_holidays WHERE company_id=? AND holiday_date>=? ORDER BY holiday_date ASC LIMIT 20',[c,todayIso])
    ]);
    if(!members.length)return res.json({types:types.map(t=>({...t,paid:!!Number(t.paid),tracksBalance:!!Number(t.tracks_balance)})),members:[],upcomingHolidays});
    const empIds=members.map(m=>m.id),empMarks=empIds.map(()=>'?').join(',');
    const [ledger,pending]=await Promise.all([
      requestScopedDb(db,req.user).query(`SELECT employee_id,leave_type_id,COALESCE(SUM(days),0) AS balance FROM leave_ledger WHERE company_id=? AND employee_id IN (${empMarks}) GROUP BY employee_id,leave_type_id`,[c,...empIds]),
      requestScopedDb(db,req.user).query(`SELECT employee_id,leave_type_id,COALESCE(SUM(leave_days),0) AS pending FROM leave_requests WHERE company_id=? AND employee_id IN (${empMarks}) AND status='Pending' GROUP BY employee_id,leave_type_id`,[c,...empIds])
    ]);
    const balMap=new Map(ledger.map(r=>[`${r.employee_id}|${r.leave_type_id}`,Number(r.balance||0)]));
    const penMap=new Map(pending.map(r=>[`${r.employee_id}|${r.leave_type_id}`,Number(r.pending||0)]));
    res.json({
      types:types.map(t=>({id:t.id,code:t.code,name:t.name,paid:!!Number(t.paid),tracksBalance:!!Number(t.tracks_balance),annualEntitlement:t.annual_entitlement!==null?Number(t.annual_entitlement):null})),
      members:members.map(m=>({
        employeeId:m.id,employeeNumber:m.employee_number,displayName:m.display_name,
        balances:types.filter(t=>Number(t.tracks_balance)).map(t=>{
          const balance=Math.round((balMap.get(`${m.id}|${t.id}`)||0)*100)/100;
          const pen=Math.round((penMap.get(`${m.id}|${t.id}`)||0)*100)/100;
          return {typeId:t.id,code:t.code,name:t.name,balance,pending:pen,available:Math.max(0,Math.round((balance-pen)*100)/100)};
        })
      })),
      upcomingHolidays
    });
  }));
  app.get('/api/team/punches',auth,manager,wrap(async(req,res)=>{const e=await linked(requestScopedDb(db,req.user).query,req.user);res.json(await requestScopedDb(db,req.user).query('SELECT p.id,p.occurred_at,p.direction,p.source,p.work_mode,e.display_name,e.employee_number FROM punches p JOIN reporting_lines l ON l.employee_id=p.employee_id AND l.company_id=p.company_id JOIN employees e ON e.id=p.employee_id AND e.company_id=p.company_id WHERE l.manager_employee_id=? AND p.company_id=? AND e.status=? ORDER BY p.occurred_at DESC LIMIT 100',[e.id,req.user.company_id,'Active']))}));
  app.get('/api/team/presence',auth,manager,wrap(async(req,res)=>{
    const day=typeof req.query.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(req.query.date)?req.query.date:new Date().toISOString().slice(0,10);
    const mgr=await linked(requestScopedDb(db,req.user).query,req.user),c=req.user.company_id;
    const reports=await requestScopedDb(db,req.user).query(
      `SELECT e.id,e.employee_number,e.display_name,s.id AS site_id,s.name AS site_name,dp.id AS department_id,dp.name AS department_name
       FROM reporting_lines l
       JOIN employees e ON e.id=l.employee_id AND e.company_id=l.company_id
       LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
       LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id
       LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=e.company_id
       WHERE l.manager_employee_id=? AND l.company_id=? AND e.status='Active'
       ORDER BY e.display_name, a.effective_from DESC`,
      [day,day,mgr.id,c]
    );
    const seen=new Set(),team=[];
    for(const r of reports){if(!seen.has(r.id)){seen.add(r.id);team.push(r);}}
    if(!team.length)return res.json({date:day,items:[]});
    const ids=team.map(x=>x.id),marks=ids.map(()=>'?').join(',');
    const dayStart=`${day}T00:00:00.000Z`,dayEnd=`${day}T23:59:59.999Z`;
    const [punches,leaves,rosters]=await Promise.all([
      requestScopedDb(db,req.user).query(`SELECT employee_id,occurred_at,direction,source,work_mode FROM punches WHERE company_id=? AND employee_id IN (${marks}) AND occurred_at>=? AND occurred_at<=? ORDER BY occurred_at ASC`,[c,...ids,dayStart,dayEnd]),
      requestScopedDb(db,req.user).query(`SELECT employee_id,start_date,end_date,t.name AS leave_type FROM leave_requests r LEFT JOIN leave_types t ON t.id=r.leave_type_id WHERE r.company_id=? AND r.employee_id IN (${marks}) AND r.status='Approved' AND r.start_date<=? AND r.end_date>=?`,[c,...ids,day,day]),
      requestScopedDb(db,req.user).query(`SELECT r.employee_id,r.shift_start,r.shift_end,r.grace_minutes,m.name AS shift_name,m.start_time,m.end_time FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id WHERE r.company_id=? AND r.employee_id IN (${marks}) AND r.shift_date=?`,[c,...ids,day])
    ]);
    const items=team.map(emp=>{
      const ps=punches.filter(p=>p.employee_id===emp.id);
      const lv=leaves.find(l=>l.employee_id===emp.id);
      const rst=rosters.find(r=>r.employee_id===emp.id);
      const firstIn=ps.find(p=>p.direction==='IN')||null;
      const lastPunch=ps[ps.length-1]||null;
      const lastOut=[...ps].reverse().find(p=>p.direction==='OUT')||null;
      let workedMinutes=0,openIn=null;
      for(const p of ps){
        if(p.direction==='IN'&&openIn===null)openIn=Date.parse(p.occurred_at);
        else if(p.direction==='OUT'&&openIn!==null){workedMinutes+=Math.max(0,Math.round((Date.parse(p.occurred_at)-openIn)/60000));openIn=null;}
      }
      let lateMinutes=0;
      if(firstIn&&rst&&rst.shift_start){
        const diff=Math.round((Date.parse(firstIn.occurred_at)-Date.parse(rst.shift_start))/60000)-(Number(rst.grace_minutes)||0);
        if(diff>0)lateMinutes=diff;
      }
      let state='Not Punched';
      if(lv)state='On Leave';
      else if(ps.length){
        if(lastPunch?.direction==='IN')state=lateMinutes>0?'Late · In':'Clocked In';
        else state=lateMinutes>0?'Late':'Present';
      }
      return {
        employeeId:emp.id,employeeNumber:emp.employee_number,displayName:emp.display_name,
        siteId:emp.site_id||null,siteName:emp.site_name||null,departmentId:emp.department_id||null,departmentName:emp.department_name||null,
        shiftName:rst?.shift_name||null,shiftWindow:rst?.start_time&&rst?.end_time?`${rst.start_time}–${rst.end_time}`:null,
        leaveType:lv?.leave_type||(lv?'Approved Leave':null),
        firstIn:firstIn?.occurred_at||null,lastOut:lastOut?.occurred_at||null,
        workMode:firstIn?.work_mode||lastPunch?.work_mode||null,
        punchCount:ps.length,workedMinutes,lateMinutes,state
      };
    });
    res.json({date:day,items});
  }));
  app.post('/api/team/leave/:id/decision',auth,manager,wrap(async(req,res)=>{
    const d=z.object({decision:z.enum(['Approved','Rejected']),reason:text(1,500)}).parse(req.body);
    let notifyMeta=null;
    await db.scopedTransaction(req.user,async q=>{
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const e=await linked(q,req.user);
      const scope=await approvalTeamPredicate(q,req.user.company_id,e.id,'r.employee_id','r.company_id');
      const rows=await q(`SELECT r.employee_id,r.start_date,r.end_date,r.status,r.requires_l2,r.submitted_by,r.leave_days,p.display_name,p.email FROM leave_requests r JOIN reporting_lines l ON l.employee_id=r.employee_id AND l.company_id=r.company_id JOIN employees p ON p.id=r.employee_id AND p.company_id=r.company_id WHERE r.id=? AND r.company_id=? AND ${scope} AND p.status=?`,[req.params.id,req.user.company_id,'Active']);
      if(!rows.length)throw fail('Request not found.',404);
      const r=rows[0];
      if(r.employee_id===e.id||r.submitted_by===req.user.id)throw fail('You cannot decide your own request.',403);
      if(r.status!=='Pending')throw fail('Request has already been decided.',409);
      if(d.decision==='Approved')await assertLeavePeriodOpen(q,req.user.company_id,r);
      const now=new Date().toISOString();
      if(d.decision==='Approved'&&Number(r.requires_l2)===1){
        await q("UPDATE leave_requests SET status='L1 Approved',approval_stage='L2',l1_approved_by=?,l1_approved_at=?,decision_reason=? WHERE id=? AND company_id=?",[req.user.id,now,d.reason,req.params.id,req.user.company_id]);
        await audit(q,req.user,'leave.l1_approved',req.params.id);
        return;
      }
      if(d.decision==='Approved'){
        const overlaps=await q('SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status=? AND start_date<=? AND end_date>=?',[req.user.company_id,r.employee_id,'Approved',r.end_date,r.start_date]);
        if(overlaps.length)throw fail('An approved request overlaps this period.',409);
        await debitTrackedBalance(q,req.user,req.params.id,r.employee_id,Number(r.leave_days));
      }
      await q("UPDATE leave_requests SET status=?,approval_stage='Completed',decided_by=?,decided_at=?,decision_reason=? WHERE id=? AND company_id=?",[d.decision,req.user.id,now,d.reason,req.params.id,req.user.company_id]);
      await audit(q,req.user,'leave.'+d.decision.toLowerCase(),req.params.id);
      notifyMeta={name:r.display_name,email:r.email,from:r.start_date,to:r.end_date,days:r.leave_days};
    });
    if(notifyMeta){
      triggerTransactionalEvent(requestScopedDb(db,req.user),req.user.company_id,'leave_decision',{
        subject:`Leave ${d.decision}: ${notifyMeta.name} (${notifyMeta.from} to ${notifyMeta.to})`,
        summary:`${notifyMeta.name}'s ${notifyMeta.days}-day leave request (${notifyMeta.from} to ${notifyMeta.to}) was ${d.decision.toLowerCase()} by manager. Note: ${d.reason}`,
        recipientEmail:notifyMeta.email||undefined,
        payload:{requestId:req.params.id,decision:d.decision,days:notifyMeta.days},
      }).catch(()=>{});
    }
    res.status(204).end();
  }));
  app.post('/api/team/leave/bulk-decision',auth,manager,wrap(async(req,res)=>{
    const d=z.object({ids:z.array(z.string().uuid()).min(1).max(100),decision:z.enum(['Approved','Rejected']),reason:text(1,500)}).parse(req.body);
    let processed=0;const skipped=[];
    await db.scopedTransaction(req.user,async q=>{
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      const e=await linked(q,req.user);
      const scope=await approvalTeamPredicate(q,req.user.company_id,e.id,'r.employee_id','r.company_id');
      for(const id of [...new Set(d.ids)]){
        const rows=await q(`SELECT r.employee_id,r.start_date,r.end_date,r.status,r.requires_l2,r.submitted_by,r.leave_days,p.display_name FROM leave_requests r JOIN reporting_lines l ON l.employee_id=r.employee_id AND l.company_id=r.company_id JOIN employees p ON p.id=r.employee_id AND p.company_id=r.company_id WHERE r.id=? AND r.company_id=? AND ${scope} AND p.status=?`,[id,req.user.company_id,'Active']);
        if(!rows.length){skipped.push({id,error:'Not in your authorized reporting tree or not found.'});continue}
        const r=rows[0];
        if(r.employee_id===e.id||r.submitted_by===req.user.id){skipped.push({id,name:r.display_name,error:'You cannot decide your own request.'});continue}
        if(r.status!=='Pending'){skipped.push({id,name:r.display_name,error:'Request has already been decided.'});continue}
        if(d.decision==='Approved'){
          try{await assertLeavePeriodOpen(q,req.user.company_id,r)}catch(err){if(err.status!==409)throw err;skipped.push({id,name:r.display_name,error:err.message});continue}
        }
        const now=new Date().toISOString();
        if(d.decision==='Approved'&&Number(r.requires_l2)===1){
          await q("UPDATE leave_requests SET status='L1 Approved',approval_stage='L2',l1_approved_by=?,l1_approved_at=?,decision_reason=? WHERE id=? AND company_id=?",[req.user.id,now,d.reason,id,req.user.company_id]);
          await audit(q,req.user,'leave.l1_approved',id);
          processed++;
          continue;
        }
        if(d.decision==='Approved'){
          const overlaps=await q('SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status=? AND start_date<=? AND end_date>=?',[req.user.company_id,r.employee_id,'Approved',r.end_date,r.start_date]);
          if(overlaps.length){skipped.push({id,name:r.display_name,error:'An approved request overlaps this period.'});continue}
          try{await debitTrackedBalance(q,req.user,id,r.employee_id,Number(r.leave_days),{checkOnly:true})}catch(err){if(err.status!==409)throw err;skipped.push({id,name:r.display_name,error:err.message});continue}
          await debitTrackedBalance(q,req.user,id,r.employee_id,Number(r.leave_days));
        }
        await q("UPDATE leave_requests SET status=?,approval_stage='Completed',decided_by=?,decided_at=?,decision_reason=? WHERE id=? AND company_id=?",[d.decision,req.user.id,now,d.reason,id,req.user.company_id]);
        await audit(q,req.user,'leave.'+d.decision.toLowerCase(),id);
        processed++;
      }
    });
    res.json({processed,skipped});
  }));
  app.put('/api/reporting-lines/bulk',auth,can('access.employees'),wrap(async(req,res)=>{
    const d=z.object({
      employeeIds:z.array(z.string().uuid()).max(250).optional(),
      fromManagerEmployeeId:z.string().uuid().optional(),
      managerEmployeeId:z.string().uuid(),
      reason:z.string().trim().max(500).optional()
    }).refine(x=>(x.employeeIds&&x.employeeIds.length>0)||x.fromManagerEmployeeId,'Select employees or a source manager to reassign.').parse(req.body);
    let updated=0;
    const skipped=[];
    await db.scopedTransaction(req.user,async q=>{
      const c=req.user.company_id;
      const mgrEmp=await q('SELECT id,display_name FROM employees WHERE id=? AND company_id=? AND status=?',[d.managerEmployeeId,c,'Active']);
      if(!mgrEmp.length)throw fail('Target manager not found.',404);
      const mgrAcct=await q('SELECT u.id FROM employee_accounts a JOIN users u ON u.id=a.user_id AND u.company_id=a.company_id LEFT JOIN role_assignments g ON g.user_id=u.id AND g.company_id=a.company_id AND g.role=? WHERE a.company_id=? AND a.employee_id=? AND (u.role=? OR g.role=?)',['manager',c,d.managerEmployeeId,'manager','manager']);
      if(!mgrAcct.length)throw fail('Target manager needs Manager access.',400);

      let targetIds=[...(d.employeeIds||[])];
      if(d.fromManagerEmployeeId){
        const fromReports=await q('SELECT r.employee_id FROM reporting_lines r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.company_id=? AND r.manager_employee_id=? AND e.status=?',[c,d.fromManagerEmployeeId,'Active']);
        targetIds.push(...fromReports.map(r=>r.employee_id));
      }
      targetIds=[...new Set(targetIds)];
      if(!targetIds.length)return;

      // Build ancestor set of target manager to prevent circular reporting hierarchies.
      const allLines=await q('SELECT employee_id,manager_employee_id FROM reporting_lines WHERE company_id=?',[c]);
      const mgrOf=new Map(allLines.map(r=>[r.employee_id,r.manager_employee_id]));
      const ancestors=new Set([d.managerEmployeeId]);
      let cur=mgrOf.get(d.managerEmployeeId),hops=0;
      while(cur&&!ancestors.has(cur)&&hops<200){ancestors.add(cur);cur=mgrOf.get(cur);hops++;}

      for(const empId of targetIds){
        const empRows=await q('SELECT id,display_name FROM employees WHERE id=? AND company_id=? AND status=?',[empId,c,'Active']);
        if(!empRows.length){skipped.push({id:empId,error:'Employee not found or inactive.'});continue}
        if(empId===d.managerEmployeeId){skipped.push({id:empId,name:empRows[0].display_name,error:'An employee cannot manage themselves.'});continue}
        if(ancestors.has(empId)){skipped.push({id:empId,name:empRows[0].display_name,error:'Would create a circular reporting line.'});continue}
        const existing=await q('SELECT employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[c,empId]);
        if(existing.length)await q('UPDATE reporting_lines SET manager_employee_id=? WHERE company_id=? AND employee_id=?',[d.managerEmployeeId,c,empId]);
        else await q('INSERT INTO reporting_lines(employee_id,company_id,manager_employee_id) VALUES(?,?,?)',[empId,c,d.managerEmployeeId]);
        await audit(q,req.user,'reporting_line.bulk_updated',empId);
        updated++;
      }
    });
    res.json({updated,skipped});
  }));
  app.get('/api/self/sessions',auth,wrap(async(req,res)=>{
    const nowIso=new Date().toISOString();
    const rows=await requestScopedDb(db,req.user).query(
      'SELECT session_id,token_hash,created_at,last_seen_at,expires_at,ip_address,user_agent FROM sessions WHERE user_id=? AND expires_at>? ORDER BY COALESCE(last_seen_at,created_at,expires_at) DESC',
      [req.user.id,nowIso]
    );
    res.json({
      items:rows.map(r=>({
        sessionId:r.session_id,
        createdAt:r.created_at||null,
        lastSeenAt:r.last_seen_at||null,
        expiresAt:r.expires_at,
        ipAddress:r.ip_address||null,
        userAgent:r.user_agent||null,
        isCurrent:Boolean(req.sessionTokenHash&&r.token_hash===req.sessionTokenHash)
      }))
    });
  }));
  app.delete('/api/self/sessions/:sessionId',auth,wrap(async(req,res)=>{
    const sessionId=z.string().uuid().parse(req.params.sessionId);
    await db.scopedTransaction(req.user,async q=>{
      const rows=await q('SELECT session_id FROM sessions WHERE session_id=? AND user_id=?',[sessionId,req.user.id]);
      if(!rows.length)throw fail('Session not found.',404);
      if(db.singleIdentityRouting)await expireSharedSessions(q,{companyId:req.user.home_company_id||req.user.company_id,userId:req.user.id,sessionId});
      else if(db.provider==='mssql')await q('EXEC dbo.inattend_revoke_session_by_id ?, ?, ?',[sessionId,req.user.company_id,req.user.id]);
      else await q('DELETE FROM sessions WHERE session_id=? AND user_id=?',[sessionId,req.user.id]);
      await audit(q,req.user,'account.session_revoked',req.user.id);
    });
    res.status(204).end();
  }));
  app.post('/api/self/sessions/revoke-others',auth,wrap(async(req,res)=>{
    let revoked=0;
    await db.scopedTransaction(req.user,async q=>{
      const cnt=await q('SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND token_hash<>? AND expires_at>?',[req.user.id,req.sessionTokenHash||'',new Date().toISOString()]);
      revoked=Number(cnt[0]?.n||0);
      if(db.singleIdentityRouting)await expireSharedSessions(q,{companyId:req.user.home_company_id||req.user.company_id,userId:req.user.id,exceptTokenHash:req.sessionTokenHash||undefined});
      else if(db.provider==='mssql')await q('EXEC dbo.inattend_revoke_other_sessions ?, ?, ?',[req.user.id,req.user.company_id,req.sessionTokenHash||'']);
      else await q('DELETE FROM sessions WHERE user_id=? AND token_hash<>?',[req.user.id,req.sessionTokenHash||'']);
      await audit(q,req.user,'account.other_sessions_revoked',req.user.id);
    });
    res.json({revoked});
  }));
  app.post('/api/password/change',auth,wrap(async(req,res)=>{const d=z.object({currentPassword:z.string().min(1).max(256),newPassword:z.string().refine(validatePassword,'Password does not meet requirements.')}).parse(req.body);await db.scopedTransaction(req.user,async q=>{const rows=await q('SELECT password_hash FROM users WHERE id=? AND company_id=?',[req.user.id,req.user.company_id]);if(!rows.length||!verifyPassword(d.currentPassword,rows[0].password_hash))throw fail('Current password is incorrect.',403);if(verifyPassword(d.newPassword,rows[0].password_hash))throw fail('Choose a different password.',400);await q('UPDATE users SET password_hash=? WHERE id=? AND company_id=?',[hashPassword(d.newPassword),req.user.id,req.user.company_id]);if(db.singleIdentityRouting)await expireSharedSessions(q,{companyId:req.user.home_company_id||req.user.company_id,userId:req.user.id});else if(db.provider==='mssql')await q('EXEC dbo.inattend_revoke_user_sessions ?, ?',[req.user.id,req.user.company_id]);else await q('DELETE FROM sessions WHERE user_id=?',[req.user.id]);await audit(q,req.user,'account.password_changed',req.user.id)});if(req.app.locals.clearSessionCookie){req.app.locals.clearSessionCookie(req,res)}else{const https=Boolean(req.secure);res.clearCookie('inattend_session',{httpOnly:true,sameSite:'lax',secure:https,path:'/'});if(https)res.clearCookie('inattend_session',{httpOnly:true,sameSite:'none',secure:true,partitioned:true,path:'/'});}res.status(204).end()}));
}
