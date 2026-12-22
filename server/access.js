import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { hashPassword, validatePassword } from './security.js';
import {discover} from './bootstrap-discovery.js';
import {expireSharedSessions} from './auth-session-scope.js';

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
  'kiosk.manage':'Operate site kiosk terminals, verify PIN check-ins and review field check-in logs',
  'leave.read':'View organization leave requests, calendars and balances',
  'leave.admin':'Configure leave calendars, holidays and balances and decide administrator requests',
  'system.read':'View application, database and security health',
  'settings.org':'Set organization display defaults',
  'company.configure':'Enable or disable application modules, payroll mode, and Simple/Advanced setup'
};
export const ROLES = {
  hr_admin:{label:'HR Administrator',admin:true,permissions:['people.read','people.write','org.read','org.write','access.employees','attendance.read','leave.read','leave.admin','payroll.read','payroll.close']},
  attendance_admin:{label:'Attendance Administrator',admin:true,permissions:['people.read','org.read','attendance.read','attendance.write','leave.read','leave.admin','payroll.read','payroll.prepare']},
  system_admin:{label:'System Administrator',admin:true,permissions:['system.read','access.admins','settings.org','company.configure','devices.manage','kiosk.manage']},
  manager:{label:'Manager',admin:false,permissions:[]}
};
export const ADMIN_ROLES = Object.keys(ROLES).filter(r=>ROLES[r].admin);
export const permissionsFor = roles => [...new Set(roles.flatMap(r=>ROLES[r]?.permissions||[]))].sort();

const fail=(message,status)=>Object.assign(new Error(message),{status});

// Resolve the active company for the request and the user's roles and permissions in it.
// The client may ask for another company with X-Company-Id; it must hold a role assignment there.
export async function resolveAccess(db,req,user){
  const home=user.company_id,requested=req.get('x-company-id')||'';
  const assignments=await discover(db,'roleCompanies',[user.id]);
  let companies=[...new Set([home,...assignments.map(a=>a.company_id)])];
  const active=requested||home;
  if(!companies.includes(active))throw fail('You do not have access to that company.',403);
  let tenantId;
  if(db.trustedTenantRouting){
    tenantId=await db.resolveTrustedCompanyTenant({company_id:home,companies});
    const verified=[];
    for(const company of companies){
      const companyTenant=company===home?tenantId:await db.resolveTrustedCompanyTenant({company_id:company,companies});
      if(companyTenant.toLowerCase()===tenantId.toLowerCase())verified.push(company);
    }
    companies=verified;
    if(!companies.includes(active))throw fail('You do not have access to that company.',403);
  }
  if(db.verifyCompanyMembership!==undefined){
    if(typeof db.verifyCompanyMembership!=='function')throw new Error('Company membership verification is unavailable.');
    const verified=[];
    for(const company of companies){
      if(company===home){verified.push(company);continue}
      const result=await db.verifyCompanyMembership({id:user.id,company_id:company,companies,...(tenantId?{tenant_id:tenantId}:{})});
      if(result!==true&&result!==false)throw new Error('Company membership verification is invalid.');
      if(result)verified.push(company);
    }
    companies=verified;
    if(!companies.includes(active))throw fail('You do not have access to that company.',403);
  }
  const {grants,sitePermissions}=await db.scopedTransaction({company_id:active,companies,...(tenantId?{tenant_id:tenantId}:{})},async q=>{
    const grants=await q('SELECT role,site_id FROM role_assignments WHERE user_id=? AND company_id=?',[user.id,active]);
    const sitePermissions={};
    for(const grant of grants.filter(a=>a.site_id)){const site=await q('SELECT id FROM sites WHERE id=? AND company_id=?',[grant.site_id,active]);if(!site.length)continue;for(const permission of ROLES[grant.role]?.permissions||[]){if(!sitePermissions[permission])sitePermissions[permission]=[];if(!sitePermissions[permission].includes(grant.site_id))sitePermissions[permission].push(grant.site_id)}}
    return {grants,sitePermissions};
  });
  const roles=new Set(grants.filter(a=>!a.site_id).map(a=>a.role));
  // Legacy manager accounts predate role assignments; an explicit scoped grant must never
  // be silently upgraded by the old users.role fallback.
  if(active===home&&user.role==='manager'&&!grants.some(a=>a.role==='manager'))roles.add('manager');
  const list=[...roles];
  return {home_company_id:home,company_id:active,companies,...(tenantId?{tenant_id:tenantId}:{}),roles:[...list,...(list.some(r=>ROLES[r]?.admin)?['admin']:[]),...(active===home?['employee']:[])],permissions:permissionsFor(list),sitePermissions};
}

// Middleware: allow when the user holds ANY of the listed permissions in the active company.
export const can=(...needed)=>(req,res,next)=>needed.some(p=>req.user.permissions.includes(p))?next():res.status(403).json({error:'Not permitted.'});
// Only explicitly adapted routes may use a site-scoped grant. All other `can` routes
// continue to require a company-wide grant, so a restricted role cannot leak other sites.
export const canAtSite=(...needed)=>(req,res,next)=>{if(needed.some(p=>req.user.permissions.includes(p))){req.siteScope=null;return next()}const ids=[...new Set(needed.flatMap(p=>req.user.sitePermissions?.[p]||[]))];if(!ids.length)return res.status(403).json({error:'Not permitted.'});if(req.app.locals.dbProvider!=='sqlite')return res.status(409).json({error:'Site-scoped access requires the verified SQLite provider.'});req.siteScope=ids;next()};
// Explicitly verified site-scoped READ middleware (live SQL Server 2022 matrix passed 20/20).
function verifiedSiteScope(needed,operation){
  return (req,res,next)=>{
    if(needed.some(p=>req.user.permissions.includes(p))){req.siteScope=null;return next()}
    const ids=[...new Set(needed.flatMap(p=>req.user.sitePermissions?.[p]||[]))];
    if(!ids.length)return res.status(403).json({error:'Not permitted.'});
    if(!['sqlite','mssql'].includes(req.app.locals.dbProvider))return res.status(409).json({error:`Site-scoped ${operation} requires a verified provider.`});
    req.siteScope=ids;
    next();
  };
}
export const canAtSiteRead=(...needed)=>verifiedSiteScope(needed,'read access');
// Only the site sign-off and withdrawal handlers check the target site in their transaction.
export const canSignPayrollSite=verifiedSiteScope(['payroll.close'],'payroll sign-off');

export function registerAccess(app,{db,auth,wrap,audit}){
  app.get('/api/access/roles',auth,can('access.admins','access.employees'),(req,res)=>res.json({roles:Object.entries(ROLES).map(([id,r])=>({id,...r})),permissions:PERMISSIONS}));
  app.get('/api/access/assignments',auth,can('access.admins','access.employees'),wrap(async(req,res)=>{
    const {users,rows}=await db.scopedTransaction(req.user,async q=>({
      users:await q('SELECT u.id,u.username,u.display_name,u.role,u.mfa_policy,COALESCE(mfa.enabled,0) AS mfa_enabled,u.company_id AS home_company_id,a.employee_id FROM users u LEFT JOIN user_mfa mfa ON mfa.user_id=u.id LEFT JOIN employee_accounts a ON a.user_id=u.id AND a.company_id=? WHERE u.company_id=? OR u.id IN (SELECT user_id FROM role_assignments WHERE company_id=?) ORDER BY u.display_name',[req.user.company_id,req.user.company_id,req.user.company_id]),
      rows:await q('SELECT user_id,role,site_id,created_at FROM role_assignments WHERE company_id=?',[req.user.company_id])
    }));
    res.json(users.map(u=>({...u,mfa_enabled:Boolean(u.mfa_enabled),mfa_policy:u.mfa_policy||'inherit',roles:rows.filter(r=>r.user_id===u.id).map(r=>r.role),roleGrants:rows.filter(r=>r.user_id===u.id).map(r=>({role:r.role,siteId:r.site_id||null}))})));
  }));
  const body=z.object({userId:z.string().uuid(),role:z.enum(['hr_admin','attendance_admin','system_admin']),siteId:z.string().uuid().optional()}).strict();
  app.post('/api/access/assignments',auth,can('access.admins'),wrap(async(req,res)=>{
    const d=body.parse(req.body);
    if(!req.user.roles.includes(d.role))throw fail('You can only grant an administrator role you hold in this company.',403);
    await db.scopedTransaction(req.user,async q=>{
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
    await db.scopedTransaction(req.user,async q=>{
      // Serialize role revocations for a company so concurrent requests cannot remove its last administrator.
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);
      if(d.role==='system_admin'){const rest=await q('SELECT user_id FROM role_assignments WHERE company_id=? AND role=? AND user_id<>?',[req.user.company_id,'system_admin',d.userId]);if(!rest.length)throw fail('At least one System Administrator must remain.',409)}
      if(db.singleIdentityRouting)await q('EXEC dbo.inattend_single_identity_revoke_role ?,?,?,?,?',[req.sessionTokenHash,req.user.id,req.user.company_id,d.userId,d.role]);
      else if(db.provider==='mssql')await q('EXEC dbo.inattend_scoped_revoke_role_assignment ?, ?, ?',[d.userId,req.user.company_id,d.role]);
      else await q('DELETE FROM role_assignments WHERE user_id=? AND company_id=? AND role=?',[d.userId,req.user.company_id,d.role]);
      await audit(q,req.user,`role.revoked.${d.role}`,d.userId);
    });
    res.status(204).end();
  }));

  async function targetIsAdmin(q,companyId,userId,baseRole){
    if(baseRole==='admin')return true;
    const grants=await q("SELECT role FROM role_assignments WHERE user_id=? AND company_id=? AND role IN ('hr_admin','attendance_admin','system_admin')",[userId,companyId]);
    return grants.length>0;
  }

  // Admin password reset with separation-of-duties: HR Admin (access.employees) may reset standard/manager accounts,
  // while resetting any administrator account requires System Admin (access.admins). Revokes all target sessions immediately.
  app.post('/api/access/users/:userId/reset-password',auth,can('access.employees','access.admins'),wrap(async(req,res)=>{
    const targetUserId=z.string().uuid().parse(req.params.userId);
    if(targetUserId===req.user.id)throw fail('Use My Account to change your own password.',400);
    const d=z.object({
      newPassword:z.string().refine(validatePassword,'Use at least 12 characters with uppercase, lowercase, number, and special character.'),
      reason:z.string().trim().min(3).max(500)
    }).parse(req.body);
    let revokedSessions=0;
    await db.scopedTransaction(req.user,async q=>{
      const rows=await q('SELECT id,username,display_name,role FROM users WHERE id=? AND company_id=?',[targetUserId,req.user.company_id]);
      if(!rows.length)throw fail('Account not found in this company.',404);
      const isTargetAdmin=await targetIsAdmin(q,req.user.company_id,targetUserId,rows[0].role);
      if(isTargetAdmin&&!req.user.permissions.includes('access.admins')){
        throw fail('Only a System Administrator can reset an administrator account password.',403);
      }
      await q('UPDATE users SET password_hash=? WHERE id=? AND company_id=?',[hashPassword(d.newPassword),targetUserId,req.user.company_id]);
      const activeSess=await q('SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND expires_at>?',[targetUserId,new Date().toISOString()]);
      revokedSessions=Number(activeSess[0]?.n||0);
      if(db.singleIdentityRouting)await expireSharedSessions(q,{companyId:req.user.company_id,userId:targetUserId});
      else if(db.provider==='mssql')await q('EXEC dbo.inattend_revoke_user_sessions ?, ?',[targetUserId,req.user.company_id]);
      else await q('DELETE FROM sessions WHERE user_id=?',[targetUserId]);
      await audit(q,req.user,'account.password_reset_by_admin',targetUserId);
    });
    res.json({reset:true,revokedSessions});
  }));

  // Active session management (never exposes token_hash; uses opaque session_id).
  app.get('/api/access/sessions',auth,can('access.admins','access.employees'),wrap(async(req,res)=>{
    const nowIso=new Date().toISOString();
    const canManageAdmins=req.user.permissions.includes('access.admins');
    const {rows,grants}=await db.scopedTransaction(req.user,async q=>({rows:await q(
      `SELECT s.session_id,s.token_hash,s.user_id,s.created_at,s.last_seen_at,s.expires_at,s.ip_address,s.user_agent,
              u.username,u.display_name,u.role AS base_role
       FROM sessions s
       JOIN users u ON u.id=s.user_id
       WHERE u.company_id=? AND s.expires_at>?
       ORDER BY COALESCE(s.last_seen_at,s.created_at,s.expires_at) DESC`,
      [req.user.company_id,nowIso]
    ),grants:await q('SELECT user_id,role FROM role_assignments WHERE company_id=?',[req.user.company_id])}));
    const roleMap=new Map();
    for(const g of grants){
      if(!roleMap.has(g.user_id))roleMap.set(g.user_id,[]);
      roleMap.get(g.user_id).push(g.role);
    }
    const items=[];
    for(const r of rows){
      const roles=roleMap.get(r.user_id)||[];
      const isAdmin=r.base_role==='admin'||roles.some(x=>ADMIN_ROLES.includes(x));
      if(isAdmin&&!canManageAdmins)continue;
      items.push({
        sessionId:r.session_id,
        userId:r.user_id,
        username:r.username,
        displayName:r.display_name,
        baseRole:r.base_role,
        roles,
        isAdmin,
        createdAt:r.created_at||null,
        lastSeenAt:r.last_seen_at||null,
        expiresAt:r.expires_at,
        ipAddress:r.ip_address||null,
        userAgent:r.user_agent||null,
        isCurrent:Boolean(req.sessionTokenHash&&r.token_hash===req.sessionTokenHash)
      });
    }
    res.json({items});
  }));

  app.delete('/api/access/sessions/:sessionId',auth,can('access.admins','access.employees'),wrap(async(req,res)=>{
    const sessionId=z.string().uuid().parse(req.params.sessionId);
    await db.scopedTransaction(req.user,async q=>{
      const rows=await q('SELECT s.token_hash,s.user_id,u.role AS base_role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.session_id=? AND u.company_id=?',[sessionId,req.user.company_id]);
      if(!rows.length)throw fail('Active session not found.',404);
      const isTargetAdmin=await targetIsAdmin(q,req.user.company_id,rows[0].user_id,rows[0].base_role);
      if(isTargetAdmin&&!req.user.permissions.includes('access.admins')){
        throw fail('Only a System Administrator can revoke an administrator session.',403);
      }
      if(db.singleIdentityRouting)await expireSharedSessions(q,{companyId:req.user.company_id,sessionId});
      else if(db.provider==='mssql')await q('EXEC dbo.inattend_revoke_session_by_id ?, ?, NULL',[sessionId,req.user.company_id]);
      else await q('DELETE FROM sessions WHERE session_id=?',[sessionId]);
      await audit(q,req.user,'session.revoked_by_admin',rows[0].user_id);
    });
    res.status(204).end();
  }));

  app.post('/api/access/users/:userId/revoke-sessions',auth,can('access.admins','access.employees'),wrap(async(req,res)=>{
    const targetUserId=z.string().uuid().parse(req.params.userId);
    let revoked=0;
    await db.scopedTransaction(req.user,async q=>{
      const rows=await q('SELECT id,role FROM users WHERE id=? AND company_id=?',[targetUserId,req.user.company_id]);
      if(!rows.length)throw fail('Account not found in this company.',404);
      const isTargetAdmin=await targetIsAdmin(q,req.user.company_id,targetUserId,rows[0].role);
      if(isTargetAdmin&&!req.user.permissions.includes('access.admins')){
        throw fail('Only a System Administrator can revoke an administrator’s sessions.',403);
      }
      const keepCurrent=targetUserId===req.user.id&&req.sessionTokenHash;
      const existing=keepCurrent
        ?await q('SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND token_hash<>? AND expires_at>?',[targetUserId,req.sessionTokenHash,new Date().toISOString()])
        :await q('SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND expires_at>?',[targetUserId,new Date().toISOString()]);
      revoked=Number(existing[0]?.n||0);
      if(db.singleIdentityRouting){
        await expireSharedSessions(q,{companyId:req.user.company_id,userId:targetUserId,exceptTokenHash:keepCurrent||undefined});
      }else if(db.provider==='mssql'){
        if(keepCurrent)await q('EXEC dbo.inattend_revoke_other_sessions ?, ?, ?',[targetUserId,req.user.company_id,req.sessionTokenHash]);
        else await q('EXEC dbo.inattend_revoke_user_sessions ?, ?',[targetUserId,req.user.company_id]);
      }else{
        if(keepCurrent)await q('DELETE FROM sessions WHERE user_id=? AND token_hash<>?',[targetUserId,req.sessionTokenHash]);
        else await q('DELETE FROM sessions WHERE user_id=?',[targetUserId]);
      }
      await audit(q,req.user,'session.user_all_revoked',targetUserId);
    });
    res.json({revoked});
  }));
}
