import {discoverScopedAuth,discoverScopedCompanies,isScopedAuthDiscovery} from './scoped-auth-discovery.js';
import {discoverScopedSftp} from './scoped-sftp-discovery.js';

// Fixed discovery operations only. These return identifiers, never credentials.
// The database identity must be provisioned separately with narrow read access.
export const DISCOVERY_QUERIES=Object.freeze({
 session:'SELECT users.id,users.company_id FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>?',
 logout:'SELECT u.id,u.company_id FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?',
 reset:'SELECT id, company_id, user_id FROM password_reset_tokens WHERE token_hash=? LIMIT 1',
 device:'SELECT device_id,company_id FROM device_credentials WHERE token_hash=?',
 companies:'SELECT id FROM companies',
 login:'SELECT id,company_id FROM users WHERE username=?',
 recoveryUsername:"SELECT id,company_id FROM users WHERE LOWER(username)=? AND COALESCE(status,'Active')='Active'",
 recoveryEmail:"SELECT u.id,u.company_id FROM users u JOIN employee_accounts ea ON ea.user_id=u.id AND ea.company_id=u.company_id JOIN employees e ON e.id=ea.employee_id AND e.company_id=ea.company_id WHERE LOWER(e.email)=? AND COALESCE(u.status,'Active')='Active' LIMIT 1",
 roleCompanies:'SELECT DISTINCT company_id FROM role_assignments WHERE user_id=?',
 alertCompanies:'SELECT company_id FROM alert_scheduler_config WHERE digest_enabled=1 OR device_monitor_enabled=1',
 digestEmail:'SELECT d.id,d.company_id FROM digest_configs d JOIN companies co ON co.id=d.company_id WHERE d.is_enabled=1 AND d.email_enabled=1',
 digestWhatsapp:'SELECT d.id,d.company_id FROM digest_configs d JOIN companies co ON co.id=d.company_id WHERE d.is_enabled=1 AND d.whatsapp_enabled=1',
 sftpCandidates:"SELECT id,tenant_id,company_id FROM integration_connections WHERE is_enabled=1 AND transport='SFTP' AND direction IN ('INBOUND','BIDIRECTIONAL')",
 sftpCompanyCandidates:"SELECT id,tenant_id,company_id FROM integration_connections WHERE is_enabled=1 AND transport='SFTP' AND direction IN ('INBOUND','BIDIRECTIONAL') AND (company_id=? OR (company_id IS NULL AND tenant_id=?))",
 sftpTenantMembers:"SELECT m.company_id FROM inattend_company_tenants m JOIN inattend_tenants t ON t.id=m.tenant_id WHERE m.tenant_id=? AND t.status='Active' AND EXISTS (SELECT 1 FROM integration_connections c WHERE c.id=? AND c.tenant_id=m.tenant_id AND c.company_id IS NULL AND c.is_enabled=1 AND c.transport='SFTP' AND c.direction IN ('INBOUND','BIDIRECTIONAL')) ORDER BY m.company_id",
 userCount:'SELECT COUNT(id) AS count FROM users',
 activeSystemAdmins:"SELECT COUNT(r.user_id) AS count FROM role_assignments r JOIN users u ON u.id=r.user_id WHERE r.role='system_admin' AND r.site_id IS NULL AND COALESCE(u.status,'Active')='Active'",
});

export function discoverySql(operation,provider){
 if(!Object.hasOwn(DISCOVERY_QUERIES,operation))throw new Error('Unknown bootstrap discovery operation.');
 if(operation==='sftpTenantMembers'&&provider==='postgres')return 'SELECT company_id FROM public.inattend_sftp_tenant_members(?,?) ORDER BY company_id';
 if(operation==='sftpTenantMembers'&&provider==='mssql')return 'SELECT company_id FROM dbo.inattend_sftp_tenant_members(?,?) ORDER BY company_id';
 if(provider==='mssql'){
  if(operation==='login')return 'EXEC dbo.inattend_discover_login ?';
  if(operation==='session')return 'EXEC dbo.inattend_discover_session ?, ?';
  if(operation==='logout')return 'EXEC dbo.inattend_discover_logout ?';
  if(operation==='roleCompanies')return 'EXEC dbo.inattend_discover_role_companies ?';
  if(operation==='reset')return 'EXEC dbo.inattend_discover_reset ?';
  if(operation==='device')return 'EXEC dbo.inattend_discover_device ?';
  if(operation==='recoveryUsername')return 'EXEC dbo.inattend_discover_recovery_username ?';
  if(operation==='recoveryEmail')return 'EXEC dbo.inattend_discover_recovery_email ?';
 }
 return DISCOVERY_QUERIES[operation];
}

export function discover(db,operation,args=[]){
 if(db.singleIdentityRouting&&typeof db.refreshCompanyInventory==='function')return db.refreshCompanyInventory().then(()=>discover({...db,refreshCompanyInventory:null},operation,args));
 if(db.provider==='mssql'&&db.trustedTenantRouting&&operation==='companies'){
  if(!Array.isArray(args)||args.length)throw new Error('Invalid scoped company discovery arguments.');
  return discoverScopedCompanies(db);
 }
 if(db.provider==='mssql'&&db.trustedTenantRouting&&isScopedAuthDiscovery(operation))return discoverScopedAuth(db,operation,args);
 if(db.provider==='mssql'&&db.trustedTenantRouting&&['sftpCandidates','sftpCompanyCandidates'].includes(operation))return discoverScopedSftp(db,operation,args);
 const sql=discoverySql(operation,db.provider);
 return db.bootstrapQuery?db.bootstrapQuery(operation,args):db.query(sql,args);
}

function parseCount(value,label){
 const count=Number(value);
 if(!(['number','bigint'].includes(typeof value)||(typeof value==='string'&&/^\d+$/.test(value)))||!Number.isSafeInteger(count)||count<0)
  throw new Error(`Invalid bootstrap ${label} response.`);
 return count;
}

function parseBoolFlag(value,label){
 if(value===true||value===1||value==='1')return true;
 if(value===false||value===0||value==='0')return false;
 throw new Error(`Invalid bootstrap ${label} response.`);
}

// Parse output from dbo.inattend_bootstrap_setup_state (SQL Server, migrations 0079 + 0084 + 0085).
// Fails closed if catalog visibility is missing, any enabled RLS policy targets bootstrap counter tables,
// or any of the 5 signed bootstrap counter triggers is missing, disabled, or unsigned.
export function parseMssqlSetupState(rows){
 if(!Array.isArray(rows)||rows.length!==1||!rows[0])throw new Error('Invalid bootstrap setup state response.');
 const row=rows[0];
 if(!parseBoolFlag(row.has_view_definition,'catalog visibility'))
  throw new Error('Authoritative bootstrap setup state cannot verify catalog visibility.');
 if(parseCount(row.enabled_rls_policies,'RLS policy count')!==0)
  throw new Error('Authoritative bootstrap setup state is blocked while RLS policies target bootstrap tables.');
 const expectedTriggers=parseCount(row.expected_triggers,'expected trigger count');
 const healthyTriggers=parseCount(row.healthy_triggers,'healthy trigger count');
 if(expectedTriggers!==5||healthyTriggers!==5)
  throw new Error('Authoritative bootstrap counter triggers are missing, disabled, or unsigned.');
 const userCount=parseCount(row.user_count,'user count');
 const activeSystemAdminCount=parseCount(row.active_system_admin_count,'active administrator count');
 const hasCompanies=parseBoolFlag(row.has_companies,'company state');
 const hasTenants=parseBoolFlag(row.has_tenants,'tenant state');
 const hasSetupLock=parseBoolFlag(row.has_setup_lock,'setup lock state');
 const setupRecoveryRequired=userCount===0&&(hasCompanies||hasTenants||hasSetupLock);
 return {userCount,activeSystemAdminCount,hasCompanies,hasTenants,hasSetupLock,setupRecoveryRequired,setupRequired:userCount===0&&!setupRecoveryRequired};
}

// Aggregate-only setup state check for SQLite and SQL Server (migration 0079).
// PostgreSQL and separate un-wired bootstrap connections continue to fail closed.
export async function readSetupState(db){
 if(db.provider==='sqlite'){
  const rows=await db.query(`SELECT
   (SELECT COUNT(id) FROM users) AS user_count,
   (SELECT COUNT(r.user_id) FROM role_assignments r JOIN users u ON u.id=r.user_id WHERE r.role='system_admin' AND r.site_id IS NULL AND COALESCE(u.status,'Active')='Active') AS active_system_admin_count,
   EXISTS(SELECT 1 FROM companies) AS has_companies,
   EXISTS(SELECT 1 FROM inattend_tenants) AS has_tenants,
   EXISTS(SELECT 1 FROM setup_lock) AS has_setup_lock`);
  if(rows?.length!==1||!rows[0])throw new Error('Unable to verify setup state.');
  const row=rows[0];
  const userCount=parseCount(row.user_count,'user count');
  const activeSystemAdminCount=parseCount(row.active_system_admin_count,'active administrator count');
  const hasCompanies=parseBoolFlag(row.has_companies,'company state');
  const hasTenants=parseBoolFlag(row.has_tenants,'tenant state');
  const hasSetupLock=parseBoolFlag(row.has_setup_lock,'setup lock state');
  const setupRecoveryRequired=userCount===0&&(hasCompanies||hasTenants||hasSetupLock);
  return {userCount,activeSystemAdminCount,hasCompanies,hasTenants,hasSetupLock,setupRecoveryRequired,setupRequired:userCount===0&&!setupRecoveryRequired};
 }
 if(db.provider==='mssql'){
  if(db.bootstrapIsSeparate&&typeof db.bootstrapSetupState!=='function')
   throw new Error('Separate bootstrap setup-state check is not configured; startup is blocked.');
  const rows=typeof db.bootstrapSetupState==='function'
   ? await db.bootstrapSetupState()
   : await db.query('EXEC dbo.inattend_bootstrap_setup_state',[]);
  return parseMssqlSetupState(rows);
 }
 throw new Error('Authoritative bootstrap count visibility is not verified; network database startup is blocked.');
}

// A filtered aggregate must never be interpreted as an empty installation.
// Network engines need a database-owned, independently verified count mechanism;
// comparing two potentially restricted connections is not an attestation.
export async function bootstrapCount(db,operation){
 if(db.provider==='postgres'||db.provider==='mssql'||db.bootstrapIsSeparate)
  throw new Error('Authoritative bootstrap count visibility is not verified; network database startup is blocked.');
 const rows=await discover(db,operation);
 if(rows?.length!==1)throw new Error('Invalid bootstrap count response.');
 return parseCount(rows[0]?.count,'count');
}
