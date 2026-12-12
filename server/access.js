import { randomUUID } from 'node:crypto';
import { z } from 'zod';

// Role catalog. Permissions are fixed in code so every route checks a named capability, never a role name.
// System Admin is deliberately separate from HR: it has no people, attendance or leave data permissions.
export const PERMISSIONS = {
  'people.read':'View employee directory and profiles',
  'people.write':'Create employees and record joins, transfers, separations and rehires',
  'org.read':'View companies, sites and organization masters',
  'org.write':'Create and change companies, sites and organization masters',
  'access.employees':'Create employee accounts, grant manager access and set reporting lines',
  'access.admins':'Assign and revoke administrator roles',
  'attendance.read':'View organization punch evidence and attendance summaries',
  'attendance.write':'Record manual punches',
  'payroll.read':'View manual payroll attendance handoffs',
  'payroll.prepare':'Prepare manual payroll attendance handoffs',
  'payroll.close':'Approve and close manual payroll attendance handoffs',
  'devices.manage':'Register devices, issue credentials and map device users',
  'leave.read':'View organization leave requests, calendars and balances',
  'leave.admin':'Configure leave calendars, holidays and balances and decide administrator requests',
  'system.read':'View application, database and security health',
  'settings.org':'Set organization display defaults',
  'company.configure':'Turn company features on or off (Leave, payroll mode, Simple/Advanced setup)'
};
export const ROLES = {
  hr_admin:{label:'HR Administrator',admin:true,permissions:['people.read','people.write','org.read','org.write','access.employees','attendance.read','leave.read','leave.admin','company.configure','payroll.read','payroll.close']},
  attendance_admin:{label:'Attendance Administrator',admin:true,permissions:['people.read','org.read','attendance.read','attendance.write','devices.manage','leave.read','leave.admin','payroll.read','payroll.prepare']},
  system_admin:{label:'System Administrator',admin:true,permissions:['system.read','access.admins','settings.org']},
  manager:{label:'Manager',admin:false,permissions:[]}
};
export const ADMIN_ROLES = Object.keys(ROLES).filter(r=>ROLES[r].admin);
export const permissionsFor = roles => [...new Set(roles.flatMap(r=>ROLES[r]?.permissions||[]))].sort();

const fail=(message,status)=>Object.assign(new Error(message),{status});

// Resolve the active company for the request and the user's roles and permissions in it.
// The client may ask for another company with X-Company-Id; it must hold a role assignment there.
export async function resolveAccess(db,req,user){
  const home=user.company_id,requested=req.get('x-company-id')||'';
  const assignments=await db.query('SELECT company_id,role,site_id FROM role_assignments WHERE user_id=?',[user.id]);
  const companies=[...new Set([home,...assignments.map(a=>a.company_id)])];
  const active=requested||home;
  if(!companies.includes(active))throw fail('You do not have access to that company.',403);
  const grants=assignments.filter(a=>a.company_id===active),roles=new Set(grants.filter(a=>!a.site_id).map(a=>a.role));
  // Legacy manager accounts predate role assignments; an explicit scoped grant must never
  // be silently upgraded by the old users.role fallback.
  if(active===home&&user.role==='manager'&&!grants.some(a=>a.role==='manager'))roles.add('manager');
  const list=[...roles];
  const sitePermissions={};for(const grant of grants.filter(a=>a.site_id)){const site=await db.query('SELECT id FROM sites WHERE id=? AND company_id=?',[grant.site_id,active]);if(!site.length)continue;for(const permission of ROLES[grant.role]?.permissions||[]){if(!sitePermissions[permission])sitePermissions[permission]=[];if(!sitePermissions[permission].includes(grant.site_id))sitePermissions[permission].push(grant.site_id)}}
  return {home_company_id:home,company_id:active,companies,roles:[...list,...(list.some(r=>ROLES[r]?.admin)?['admin']:[]),...(active===home?['employee']:[])],permissions:permissionsFor(list),sitePermissions};
}

// Middleware: allow when the user holds ANY of the listed permissions in the active company.
export const can=(...needed)=>(req,res,next)=>needed.some(p=>req.user.permissions.includes(p))?next():res.status(403).json({error:'Not permitted.'});
// Only explicitly adapted routes may use a site-scoped grant. All other `can` routes
// continue to require a company-wide grant, so a restricted role cannot leak other sites.
export const canAtSite=permission=>(req,res,next)=>{if(req.user.permissions.includes(permission)){req.siteScope=null;return next()}const ids=req.user.sitePermissions?.[permission]||[];if(!ids.length)return res.status(403).json({error:'Not permitted.'});if(req.app.locals.dbProvider!=='sqlite')return res.status(409).json({error:'Site-scoped access requires the verified SQLite provider.'});req.siteScope=ids;next()};

export function registerAccess(app,{db,auth,wrap,audit}){
  app.get('/api/access/roles',auth,can('access.admins','access.employees'),(req,res)=>res.json({roles:Object.entries(ROLES).map(([id,r])=>({id,...r})),permissions:PERMISSIONS}));
  app.get('/api/access/assignments',auth,can('access.admins','access.employees'),wrap(async(req,res)=>{
    const users=await db.query('SELECT u.id,u.username,u.display_name,u.role,u.company_id AS home_company_id,a.employee_id FROM users u LEFT JOIN employee_accounts a ON a.user_id=u.id AND a.company_id=? WHERE u.company_id=? OR u.id IN (SELECT user_id FROM role_assignments WHERE company_id=?) ORDER BY u.display_name',[req.user.company_id,req.user.company_id,req.user.company_id]);
    const rows=await db.query('SELECT user_id,role,site_id,created_at FROM role_assignments WHERE company_id=?',[req.user.company_id]);
    res.json(users.map(u=>({...u,roles:rows.filter(r=>r.user_id===u.id).map(r=>r.role),roleGrants:rows.filter(r=>r.user_id===u.id).map(r=>({role:r.role,siteId:r.site_id||null}))})));
  }));
  const body=z.object({userId:z.string().uuid(),role:z.enum(['hr_admin','attendance_admin','system_admin']),siteId:z.string().uuid().optional()}).strict();
  app.post('/api/access/assignments',auth,can('access.admins'),wrap(async(req,res)=>{
    const d=body.parse(req.body);
    if(!req.user.roles.includes(d.role))throw fail('You can only grant an administrator role you hold in this company.',403);
    await db.transaction(async q=>{
      const u=await q('SELECT id FROM users WHERE id=? AND (company_id=? OR id IN (SELECT user_id FROM role_assignments WHERE company_id=?))',[d.userId,req.user.company_id,req.user.company_id]);
      if(!u.length)throw fail('Account not found.',404);
      if(d.siteId){if(d.role==='system_admin')throw fail('System Administrator is company-wide.',400);const sites=await q('SELECT id FROM sites WHERE id=? AND company_id=? AND status=?',[d.siteId,req.user.company_id,'Active']);if(!sites.length)throw fail('Site not found.',404)}
      const existing=await q('SELECT id,site_id FROM role_assignments WHERE user_id=? AND company_id=? AND role=?',[d.userId,req.user.company_id,d.role]);
      if(existing.length){if((existing[0].site_id||null)===(d.siteId||null))return;throw fail('Revoke the existing role before changing its scope.',409)}
      await q('INSERT INTO role_assignments(id,user_id,company_id,site_id,role,created_at,created_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),d.userId,req.user.company_id,d.siteId||null,d.role,new Date().toISOString(),req.user.id]);
      await audit(q,req.user,`role.granted.${d.role}`,d.userId);
    });
    res.status(204).end();
  }));
  app.post('/api/access/assignments/revoke',auth,can('access.admins'),wrap(async(req,res)=>{
    const d=body.parse(req.body);
    if(!req.user.roles.includes(d.role))throw fail('You can only revoke an administrator role you hold in this company.',403);
    await db.transaction(async q=>{
      // Serialize role revocations for a company so concurrent requests cannot remove its last administrator.
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      if(d.role==='system_admin'){const rest=await q('SELECT user_id FROM role_assignments WHERE company_id=? AND role=? AND user_id<>?',[req.user.company_id,'system_admin',d.userId]);if(!rest.length)throw fail('At least one System Administrator must remain.',409)}
      await q('DELETE FROM role_assignments WHERE user_id=? AND company_id=? AND role=?',[d.userId,req.user.company_id,d.role]);
      await audit(q,req.user,`role.revoked.${d.role}`,d.userId);
    });
    res.status(204).end();
  }));
}
