import {discoveredCompanyIdentity,requestScopedDb} from './db-scoped-view.js';
import {pruneExpiredSessions,revokeSessionByHash,sessionAuthSql} from './auth-session-scope.js';
import {bootstrapCount,discover,parseMssqlSetupState,readSetupState} from './bootstrap-discovery.js';
import {registerWeeklyOffResolutionRoutes} from './modules/onboarding/weeklyOffResolutionRoutes.js';
import {registerDirectoryRoutes} from './modules/directory/directoryRoutes.js';
import {registerOutcomeRoutes} from './modules/attendance/outcomeRoutes.js';
import {assertLeavePeriodOpen} from './modules/attendance/onBehalfPeriodGuard.js';
import {managerApprovals} from './modules/attendance/managerApprovalSummary.js';
import {managerApprovalItems} from './modules/attendance/managerApprovalItems.js';
import {employeeWeeklyOffByDate,registerSiteWeeklyOffRoutes} from './modules/onboarding/siteWeeklyOff.js';
import { registerDigestTestRoutes } from './modules/digest/testRoutes.js';
import { registerWhatsAppRoutes } from './modules/digest/whatsappRoutes.js';
import { registerSetupApplyRoutes } from './modules/onboarding/setupApplyRoutes.js';
import { loadPrimaryCompanyBranding } from './modules/branding/tenantBranding.js';
import {loadAuthorizedCompanies} from './modules/branding/authorizedCompanies.js';
import { registerManagerTeamActions } from './modules/attendance/managerTeamActions.js';
import express from 'express';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { hashPassword, verifyPassword, validatePassword, newToken, tokenHash, safeEqual } from './security.js';
import { summarizePunches,previewShift } from './domain/attendance.js';
import {siteDay} from './domain/site-time.js';
import { calculateLeaveDays } from './domain/leave.js';
import { registerSelfService } from './self-service.js';
import { registerRegularization } from './regularization.js';
import { registerRegularizationPolicy } from './regularization-policy.js';
import { registerSiteAttendance } from './site-attendance.js';
import { registerRosters } from './rosters.js';
import { registerAttendancePolicy } from './attendance-policy.js';
import { registerPayrollDrafts } from './payroll-drafts.js';
import { registerManualPayroll } from './payroll-manual.js';
import { registerPayrollPolicy } from './payroll-policy.js';
import { registerPayrollReconciliation } from './payroll-reconciliation.js';
import { registerPayrollSiteSignoffs } from './payroll-site-signoff.js';
import { registerPayrollArrears } from './payroll-arrears.js';
import { registerMilestones } from './milestones.js';
import { registerOptionalHolidays } from './optional-holidays.js';
import { registerLeaveBalances, debitTrackedBalance, checkRequestType } from './leave-balances.js';
import { registerDeviceMappings } from './device-mappings.js';
import { registerDashboards } from './dashboards.js';
import { registerDeviceEvents } from './device-events.js';
import { invalidateFlagsCache, isFlagActive, loadMergedModuleFlags, toLegacyFeatures } from './modules/flags/flagsCache.js';
import { seedNewTenantModuleFlags } from './modules/flags/flagsStore.js';
import { evaluateRouteModuleGate, requireModule } from './modules/flags/requireModule.js';
import { registerModuleFlagRoutes } from './modules/flags/flagsRoutes.js';
import { registerSelfieRoutes } from './modules/attendance/selfieStorage.js';
import { registerPunchReviewRoutes } from './modules/attendance/punchReviewRoutes.js';
import { registerBulkShiftRoutes } from './modules/attendance/bulkShiftRoutes.js';
import { registerQrKioskRoutes } from './modules/attendance/qrKioskRoutes.js';
import { registerCustomFieldsRoutes } from './modules/customFields/customFieldsRoutes.js';
import { registerMappingProfilesRoutes } from './modules/imports/mappingProfilesRoutes.js';
import { registerBatchImportRoutes } from './modules/imports/batchImportRoutes.js';
import { registerCodeMappingsRoutes } from './modules/integrations/codeMappingsRoutes.js';
import { registerConnectionsRoutes } from './modules/integrations/connectionsRoutes.js';
import { registerDlqRoutes } from './modules/integrations/dlqRoutes.js';
import { registerExportRoutes } from './modules/integrations/exportRoutes.js';
import { registerOnboardingProgressRoutes } from './modules/onboarding/progressRoutes.js';
import { registerDigestConfigRoutes } from './modules/digest/configRoutes.js';
import { registerDigestPreviewRoutes } from './modules/digest/previewRoutes.js';
import { MODULE_CATEGORIES } from '../shared/modules/catalogData.js';
import { registerPreferences } from './preferences.js';
import { registerAccess, resolveAccess, can, canAtSite, canAtSiteRead, permissionsFor } from './access.js';
import { registerOrganization, createEmployment, defaultSiteFor, resolveEmployeeName, parseDobAndBirthday, nextAvailableEmployeeCode, advanceEmployeeCodeSeriesIfNeeded } from './organization.js';
import { DEFAULT_TIME_ZONE } from './database.js';
import {assertEmployeeSiteRange,assertEmployeeSiteInstant,assertDeviceSite,siteInstantPredicate,loadLocalDayMap,localDayExpr,loadEffectiveSiteDayMap,siteLocalDayExpr} from './site-scope.js';
import { registerShiftMastersAndOutcomes } from './shift-masters.js';
import { registerLeaveAndPayrollEnhancements } from './leave-enhancements.js';
import { registerSalaryPayroll } from './salary-payroll.js';
import { registerPayrollExportTemplates } from './payroll-export-templates.js';
import { registerFieldAndKiosk } from './field-kiosk.js';
import { registerStatutoryFinance } from './statutory-finance.js';
import { registerAnalyticsAlerts, triggerTransactionalEvent, computeHardwareHealthSnapshot, loadAlertSchedulerConfig } from './analytics-alerts.js';
import { registerSecurityGovernance, verifyMfaChallenge, checkCompanyIpAllowlist, resolveScopedUserMfaStatus } from './security-governance.js';
import { registerExtendedHeatmap } from './heatmap.js';
import { registerWorkplaceSuite } from './workplace-suite.js';
import { registerEnterpriseOps } from './enterprise-ops.js';
import { registerCompensationRevisions } from './compensation-revisions.js';
import { registerLifecycleCompliance, initializePreboardingForEmployee, getLifecycleOverviewMetrics } from './lifecycle-compliance.js';
import { registerBulkImportsAndBackups, issuePasswordResetToken } from './bulk-imports-backups.js';
import { registerPlantShiftContractors } from './plant-shift-contractors.js';
import { registerPayrollLeaveAutomation } from './payroll-leave-automation.js';

const text=(min,max)=>z.string().trim().min(min).max(max);
const setup=z.object({setupKey:text(1,256),companyName:text(1,160),username:text(3,100),displayName:text(1,150),password:z.string().refine(validatePassword,'Use at least 12 characters with uppercase, lowercase, number and special character.')});
const optId=z.string().uuid().optional().or(z.literal('').transform(()=>undefined));
const employee=z.object({employeeNumber:z.string().trim().max(64).optional().or(z.literal('').transform(()=>undefined)),firstName:z.string().trim().max(80).optional().or(z.literal('').transform(()=>undefined)),lastName:z.string().trim().max(80).optional().or(z.literal('').transform(()=>undefined)),displayName:z.string().trim().max(150).optional().or(z.literal('').transform(()=>undefined)),email:z.string().trim().email().max(190),phone:z.string().trim().max(40).optional().or(z.literal('').transform(()=>undefined)),whatsappNumber:z.string().trim().max(40).optional().or(z.literal('').transform(()=>undefined)),workModeDefault:z.enum(['Site','Office','WFH','Hybrid','Field']).optional().or(z.literal('').transform(()=>undefined)),accessMode:z.enum(['ess_now','preboarding_doj','biometric_whatsapp_only']).optional().default('ess_now'),defaultShiftMasterId:optId,biometricCode:z.string().trim().max(64).optional().or(z.literal('').transform(()=>undefined)),dateOfBirth:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('').transform(()=>undefined)),birthday:z.string().regex(/^\d{2}-\d{2}$/).optional().or(z.literal('').transform(()=>undefined)),hireDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('').transform(()=>undefined)),startDate:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('').transform(()=>undefined)),siteId:optId,departmentId:optId,designationId:optId,costCentreId:optId,employmentTypeId:optId}).refine(d=>Boolean((d.displayName&&d.displayName.length>0)||(d.firstName&&d.firstName.length>0)),'First name or full name is required.');
const CONNECTION_METHODS=['adms_push','mssql_sync','vendor_sdk','rest_api'];
const deviceConfigSchema=z.object({
  inStates:z.array(z.string().trim().min(1).max(16)).max(12).optional(),
  outStates:z.array(z.string().trim().min(1).max(16)).max(12).optional(),
  mssqlServer:z.string().trim().max(120).optional(),
  mssqlDatabase:z.string().trim().max(120).optional(),
  mssqlTable:z.string().trim().regex(/^[A-Za-z_][A-Za-z0-9_.\[\]]{0,120}$/,'Use a valid SQL table or view name.').optional().or(z.literal('').transform(()=>undefined)),
  mssqlPollSeconds:z.number().int().min(10).max(3600).optional(),
  sdkMode:z.enum(['pull_service','push_listener','hikcentral','cosec_gateway','essl_sdk','zk_sdk']).optional(),
  endpointPath:z.string().trim().max(160).optional(),
  notes:z.string().trim().max(400).optional(),
}).strict().optional();
const device=z.object({
  code:text(1,64),
  name:text(1,150),
  vendor:text(1,100),
  siteId:optId,
  connectionMethod:z.enum(CONNECTION_METHODS).optional().default('rest_api'),
  serialNumber:z.string().trim().max(100).optional().or(z.literal('').transform(()=>undefined)),
  modelName:z.string().trim().max(100).optional().or(z.literal('').transform(()=>undefined)),
  tzOffset:z.string().trim().regex(/^[+-]\d{2}:\d{2}$/,'Use UTC offset format like +05:30').optional().default('+05:30'),
  connectionConfig:deviceConfigSchema,
});
const punch=z.object({employeeId:z.string().uuid(),occurredAt:z.string().datetime({offset:true}),direction:z.enum(['IN','OUT'])});
const cookieValue=req=>{const pair=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('inattend_session='));return pair?.slice('inattend_session='.length)||''};

const DEFAULT_PROD_ORIGINS=['http://localhost:3000','http://127.0.0.1:3000','http://[::1]:3000'];
const DEFAULT_DEV_ORIGINS=[...DEFAULT_PROD_ORIGINS,'http://localhost:5173','http://127.0.0.1:5173','http://[::1]:5173','http://localhost:5174','http://127.0.0.1:5174'];

export function createApp(db,{setupKey='',allowedOrigins=process.env.NODE_ENV==='production'?DEFAULT_PROD_ORIGINS:DEFAULT_DEV_ORIGINS,secureCookies=false,previewData=false}={}) {
  const extraOrigins=[process.env.APP_URL, ...(process.env.INATTEND_ALLOWED_ORIGINS||'').split(',')].map(v=>String(v||'').trim().replace(/\/+$/,'')).filter(Boolean);
  const effectiveOrigins=new Set([...allowedOrigins, ...extraOrigins]);
  const dummyPasswordHash=hashPassword(randomUUID());
  const app=express();
  const rawHops=process.env.TRUST_PROXY_HOPS;
  const parsedHops=rawHops!==undefined&&rawHops!==''?Number(rawHops):NaN;
  const trustProxy=rawHops==='loopback'?'loopback':(Number.isFinite(parsedHops)&&parsedHops>=0?parsedHops:0);
  app.set('trust proxy',trustProxy);
  app.locals.dbProvider=db.provider;app.locals.setupKeyPresent=setupKey.length>=32;app.disable('x-powered-by');
  const json32=express.json({limit:'32kb'}),json256=express.json({limit:'256kb'}),json8m=express.json({limit:'8mb'}),text256=express.text({type:['text/*','application/x-www-form-urlencoded','application/octet-stream'],limit:'256kb'});
  app.use((req,res,next)=>{
    if(/^\/api\/(?:(?:self\/)?(?:documents|expenses)|employees\/[^/]+\/documents|self\/punches\/sync|imports|org\/settings\/branding)(?:\/|$)/.test(req.path))return json8m(req,res,next);
    if(/^\/api\/devices\/adms\/iclock\/cdata(?:\/|$)/.test(req.path))return text256(req,res,next);
    if(/^\/api\/(?:self\/punches|kiosk\/punch|qr-kiosk\/scan|devices\/(?:ingest|hikvision\/event|protocol\/simulate))(?:\/|$)/.test(req.path))return json256(req,res,next);
    return json32(req,res,next);
  });
  const isHttps=req=>Boolean(secureCookies||req.secure);
  const iframeFlag=String(process.env.INATTEND_IFRAME_COOKIES||'').trim();
  const iframePreviewEnabled=iframeFlag==='1'||(iframeFlag!=='0'&&previewData&&process.env.NODE_ENV!=='production');
  const cookieOptions=req=>{
    const https=isHttps(req);
    const headerIframe=iframeFlag==='1'&&(req.get('sec-fetch-dest')==='iframe'||req.get('x-embedded-context')==='iframe');
    const crossSiteIframe=https&&(iframePreviewEnabled||headerIframe);
    return {
      httpOnly:true,
      sameSite:crossSiteIframe?'none':'lax',
      secure:https,
      ...(crossSiteIframe?{partitioned:true}:{}),
      path:'/',
    };
  };
  const clearSessionCookie=(req,res)=>{
    const https=isHttps(req);
    res.clearCookie('inattend_session',{httpOnly:true,sameSite:'lax',secure:https,path:'/'});
    if(https)res.clearCookie('inattend_session',{httpOnly:true,sameSite:'none',secure:true,partitioned:true,path:'/'});
  };
  app.locals.clearSessionCookie=clearSessionCookie;
  // Baseline browser security headers (intentionally omits X-Frame-Options/frame-ancestors to remain iframe-compatible)
  app.use((req,res,next)=>{
    res.set('X-Content-Type-Options','nosniff');
    res.set('Referrer-Policy','strict-origin-when-cross-origin');
    res.set('Permissions-Policy','camera=(self), geolocation=(self), microphone=()');
    res.set('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob:; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self'; object-src 'none'; base-uri 'self'");
    if(isHttps(req))res.set('Strict-Transport-Security','max-age=31536000; includeSubDomains');
    next();
  });
  const machinePaths=new Set(['/device-events','/device-heartbeat','/devices/ingest','/devices/adms/iclock/cdata','/devices/hikvision/event']);
  app.use('/api',(req,res,next)=>{res.set('Cache-Control','no-store');if(!['GET','HEAD','OPTIONS'].includes(req.method)&&!machinePaths.has(req.path)){const origin=req.get('origin')||'';const host=(req.get('host')||'').trim();const fwdHost=(req.get('x-forwarded-host')||'').split(',')[0].trim();const proto=isHttps(req)?'https':(req.protocol||'http');const fwdProto=(req.get('x-forwarded-proto')||'').split(',')[0].trim()||proto;const sameOrigin=Boolean(host&&origin&&origin===`${proto}://${host}`);const sameForwardedOrigin=Boolean(req.app.get('trust proxy') && req.socket.remoteAddress && req.app.get('trust proxy fn')(req.socket.remoteAddress,0) && fwdHost&&origin&&req.get('sec-fetch-site')==='same-origin'&&(origin===`${fwdProto}://${fwdHost}`));if(!effectiveOrigins.has(origin)&&!sameOrigin&&!sameForwardedOrigin)return res.status(403).json({error:'Request origin is not allowed.'})}next()});
  const attempts=new Map();
  const MAX_RATE_ENTRIES=10000;
  const limit=(req,res,next)=>{
    const now=Date.now(),key=req.ip||'unknown';
    if(attempts.size>1000){
      for(const [k,v] of attempts){if(v.until<=now)attempts.delete(k);}
      if(attempts.size>=MAX_RATE_ENTRIES){
        const oldest=attempts.keys().next().value;
        if(oldest!==undefined)attempts.delete(oldest);
      }
    }
    const entry=attempts.get(key);
    const maxAttempts=process.env.NODE_ENV==='production'?10:30;
    if(entry && entry.until>now && entry.count>=maxAttempts)return res.status(429).json({error:'Too many attempts. Try again later.'});
    if(!entry||entry.until<=now)attempts.set(key,{count:1,until:now+15*60*1000});
    else entry.count++;
    next();
  };
  const auth=async(req,res,next)=>{try{const token=cookieValue(req);if(!token)return res.status(401).json({error:'Sign in required.'});const hash=tokenHash(token),nowIso=new Date().toISOString();const candidates=await discover(db,'session',[hash,nowIso]);if(!candidates.length)return res.status(401).json({error:'Session expired. Sign in again.'});const homeDb=requestScopedDb(db,await discoveredCompanyIdentity(db,candidates[0].company_id));const rows=await homeDb.query(sessionAuthSql(db.provider),[hash,nowIso,candidates[0].id,candidates[0].company_id]);if(!rows.length)return res.status(401).json({error:'Session expired. Sign in again.'});if((rows[0].status||'Active')!=='Active'){const revoke=db.provider==='mssql'?homeDb.query('EXEC dbo.inattend_revoke_user_sessions ?, ?',[rows[0].id,rows[0].company_id]):homeDb.query('DELETE FROM sessions WHERE user_id=?',[rows[0].id]);await revoke.catch(()=>{});return res.status(401).json({error:'Account has been disabled. Contact an administrator.'})}req.sessionId=rows[0].session_id||null;req.sessionTokenHash=hash;req.user={...rows[0],...await resolveAccess(db,req,rows[0])};const companyDb=requestScopedDb(db,req.user);const lastSeen=rows[0].last_seen_at?Date.parse(rows[0].last_seen_at):0;if(!lastSeen||Date.now()-lastSeen>5*60*1000){const homeDb=requestScopedDb(db,{company_id:req.user.home_company_id,companies:req.user.companies,...(req.user.tenant_id?{tenant_id:req.user.tenant_id}:{})});homeDb.query('UPDATE sessions SET last_seen_at=? WHERE token_hash=? AND user_id=?',[nowIso,hash,req.user.id]).catch(()=>{});}if(!(await checkCompanyIpAllowlist(companyDb,req.user.company_id,req.ip)))return res.status(403).json({error:'Access from this IP address is blocked by organization IP allowlist policy.'});const modState=await loadMergedModuleFlags(companyDb.query,req.user.tenant_id||req.user.home_company_id||req.user.company_id,req.user.company_id);req.moduleState=modState;req.features=toLegacyFeatures(modState);const modGuard=evaluateRouteModuleGate(modState,req.path);if(modGuard.blocked)return res.status(403).json({error:modGuard.message,code:modGuard.code,module:modGuard.module});next()}catch(error){next(error)}};
  const admin=can('people.read','attendance.read','leave.read');
  const audit=(q,user,action,target)=>q('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',[randomUUID(),user.company_id,user.id,action,target,new Date().toISOString()]);
  const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
  registerDirectoryRoutes(app,{db,auth,wrap});
  // Leave posting and append-only enforcement: core leave requests, decisions, balances,
  // cancellations, calendar/holidays, leave types, accrual/run, accrual-rules, year-end,
  // optional-holiday creation, and team holiday decisions are verified on SQL Server 2022
  // with 3-policy RLS & zero DELETE.
  // Self optional-holiday requests, comp-off, encashment, and Postgres/MySQL stay closed (409).
  const MSSQL_VERIFIED_LEAVE_WRITE=/^\/api\/(?:leave\/(?:requests(?:\/[^/]+\/(?:decision|cancel))?|balances\/(?:credit|adjust)|calendar|holidays(?:\/bulk|\/[^/]+)?|types(?:\/[^/]+)?|accrual\/run|accrual-rules\/(?:preview|run|[^/]+)|year-end)|optional-holidays|self\/leave(?:\/[^/]+\/cancel)?|team\/(?:leave\/(?:bulk-decision|[^/]+\/decision)|holidays\/[^/]+\/decision))$/;
  app.use((req,res,next)=>{if(db.provider!=='sqlite'&&!['GET','HEAD','OPTIONS'].includes(req.method)&&/^\/api\/(?:leave|optional-holidays|self\/(?:leave|holidays|comp-off|encashment)|team\/(?:leave|holidays|comp-off))(?:\/|$)/.test(req.path)){if(db.provider==='mssql'&&MSSQL_VERIFIED_LEAVE_WRITE.test(req.path))return next();return res.status(409).json({error:'Leave changes require a verified provider.'})}next()});
  app.get('/api/health',wrap(async(_req,res)=>{await db.query('SELECT 1 AS ok');res.json({ok:true})}));
  app.get('/api/status',wrap(async(_req,res)=>{let count,setupRequired,setupRecoveryRequired=false;if(db.provider==='sqlite'||db.provider==='mssql'){const state=await readSetupState(db);count=state.userCount;setupRequired=state.setupRequired;setupRecoveryRequired=state.setupRecoveryRequired}else{count=await bootstrapCount(db,'userCount');setupRequired=count===0}const previewLoginEnabled=!setupRecoveryRequired&&previewData&&(process.env.NODE_ENV!=='production'||process.env.INATTEND_ALLOW_PREVIEW_LOGINS==='1');const primary=count>0?await loadPrimaryCompanyBranding(db.query).catch(()=>null):null;const activeCompany=primary?.companyId?{id:primary.companyId,name:primary.companyName,branding:{logoDataUrl:primary.logoDataUrl,whiteLabel:primary.whiteLabel,updatedAt:primary.updatedAt}}:null;res.json({setupRequired,setupRecoveryRequired,setupEnabled:setupKey.length>=32,dbProvider:setupRequired?db.provider:undefined,previewData,previewLoginEnabled,activeCompany})}));
  app.post('/api/setup',limit,wrap(async(req,res)=>{const data=setup.parse(req.body);if(setupKey.length<32||!safeEqual(data.setupKey,setupKey))return res.status(403).json({error:'Setup key is invalid or setup is disabled.'});const companyId=randomUUID(),userId=randomUUID(),now=new Date().toISOString();await db.transaction(async q=>{await q('INSERT INTO setup_lock(id) VALUES(?)',['initial']);if(db.provider==='mssql'){const state=parseMssqlSetupState(await q('EXEC dbo.inattend_bootstrap_setup_state'));if(!state.hasSetupLock)throw new Error('Unable to verify setup lock inside transaction.');if(state.userCount!==0)throw Object.assign(new Error('Setup is already complete.'),{status:409});if(state.hasCompanies||state.hasTenants)throw Object.assign(new Error('Existing organization or tenant data requires administrator recovery before setup.'),{status:409})}else{const rows=await q('SELECT COUNT(*) AS count FROM users');if(Number(rows[0].count)!==0)throw Object.assign(new Error('Setup is already complete.'),{status:409});if(db.provider==='sqlite'&&((await q('SELECT id FROM companies LIMIT 1')).length||(await q('SELECT id FROM inattend_tenants LIMIT 1')).length))throw Object.assign(new Error('Existing organization or tenant data requires administrator recovery before setup.'),{status:409})}await q('INSERT INTO companies(id,name,created_at) VALUES(?,?,?)',[companyId,data.companyName,now]);await q('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[userId,companyId,data.username.toLowerCase(),data.displayName,hashPassword(data.password),'admin']);for(const role of ['hr_admin','attendance_admin','system_admin'])await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),userId,companyId,role,now,userId]);await q('INSERT INTO sites(id,company_id,code,name,time_zone,status,created_at) VALUES(?,?,?,?,?,?,?)',[randomUUID(),companyId,'MAIN','Main site',DEFAULT_TIME_ZONE,'Active',now]);await seedNewTenantModuleFlags(q,companyId,userId);await audit(q,{company_id:companyId,id:userId},'organization.created',companyId)});invalidateFlagsCache(companyId);res.status(201).json({message:'Setup complete. Sign in.'})}));
  app.post('/api/login',limit,wrap(async(req,res)=>{const data=z.object({username:text(1,100),password:z.string().min(1).max(256),totpCode:z.string().trim().max(32).optional(),rememberMe:z.boolean().optional().default(false)}).parse(req.body);const uname=data.username.toLowerCase();const candidates=await discover(db,'login',[uname]);const rows=candidates.length?await requestScopedDb(db,await discoveredCompanyIdentity(db,candidates[0].company_id)).query('SELECT id,company_id,username,display_name,password_hash,role,status FROM users WHERE id=? AND company_id=? AND username=?',[candidates[0].id,candidates[0].company_id,uname]):[];const valid=verifyPassword(data.password,rows[0]?.password_hash||dummyPasswordHash);if(!rows.length||!valid){if(rows.length){await discoveredCompanyIdentity(db,rows[0].company_id).then(identity=>audit(requestScopedDb(db,identity).query,rows[0],'auth.login_failed',`user:${uname.slice(0,80)}`)).catch(()=>{})}return res.status(401).json({error:'Invalid username or password.'})}const user=rows[0];if((user.status||'Active')!=='Active'){await discoveredCompanyIdentity(db,user.company_id).then(identity=>audit(requestScopedDb(db,identity).query,user,'auth.login_blocked_disabled',`user:${uname.slice(0,80)}`)).catch(()=>{});return res.status(403).json({error:'This account has been disabled. Contact HR or System Administration.'})}const loginDb=requestScopedDb(db,await discoveredCompanyIdentity(db,user.company_id));if(!(await checkCompanyIpAllowlist(loginDb,user.company_id,req.ip)))return res.status(403).json({error:'Sign-in from this IP address is blocked by organization IP allowlist policy.'});const mfaRows=await loginDb.query('SELECT secret_base32,enabled,recovery_hashes_json FROM user_mfa WHERE user_id=? AND enabled=1',[user.id]);if(mfaRows.length){if(!data.totpCode)return res.json({mfaRequired:true});const mfaCheck=verifyMfaChallenge(mfaRows[0],data.totpCode);if(!mfaCheck.ok){await audit(loginDb.query,user,'auth.login_failed',`mfa:${uname.slice(0,80)}`).catch(()=>{});return res.status(401).json({error:'Invalid authenticator or recovery code.'})}if(mfaCheck.usedRecovery){await loginDb.query('UPDATE user_mfa SET recovery_hashes_json=?,updated_at=? WHERE user_id=?',[mfaCheck.remainingHashesJson,new Date().toISOString(),user.id]);await audit(loginDb.query,user,'security.mfa_recovery_used',user.id);}}const ttlMs=data.rememberMe?30*24*60*60*1000:8*60*60*1000;const token=newToken(),nowIso=new Date().toISOString(),expires=new Date(Date.now()+ttlMs).toISOString(),sessionId=randomUUID(),ip=String(req.ip||'').slice(0,80)||null,ua=String(req.get('user-agent')||'').slice(0,240)||null;await loginDb.query('INSERT INTO sessions(token_hash,user_id,company_id,expires_at,session_id,created_at,last_seen_at,ip_address,user_agent) VALUES(?,?,?,?,?,?,?,?,?)',[tokenHash(token),user.id,user.company_id,expires,sessionId,nowIso,nowIso,ip,ua]);res.cookie('inattend_session',token,{...cookieOptions(req),maxAge:ttlMs});res.json({user:{id:user.id,displayName:user.display_name,role:user.role},rememberMe:data.rememberMe})}));
  app.post('/api/forgot-password',limit,wrap(async(req,res)=>{
    const data=z.object({identifier:text(3,160),note:z.string().trim().max(300).optional().default('')}).parse(req.body);
    const idLower=data.identifier.trim().toLowerCase();
    let userRows=await discover(db,'recoveryUsername',[idLower]);
    if(!userRows.length){
      userRows=await discover(db,'recoveryEmail',[idLower]);
    }
    if(userRows.length){
     try{
      const candidate=userRows[0];
      const recoveryDb=requestScopedDb(db,await discoveredCompanyIdentity(db,candidate.company_id));
      const scopedUsers=await recoveryDb.query("SELECT id,company_id,username,display_name FROM users WHERE id=? AND company_id=? AND COALESCE(status,'Active')='Active'",[candidate.id,candidate.company_id]);
      if(!scopedUsers.length)throw new Error('Password recovery account is unavailable.');
      const user=scopedUsers[0];
      const nowIso=new Date().toISOString();
      await audit(recoveryDb.query,user,'auth.password_reset_requested',`user:${user.username.slice(0,80)}`).catch(()=>{});
      const links=await recoveryDb.query('SELECT ea.employee_id, e.email FROM employee_accounts ea JOIN employees e ON e.id=ea.employee_id AND e.company_id=ea.company_id WHERE ea.user_id=? AND ea.company_id=? LIMIT 1',[user.id,user.company_id]);
      const email=links[0]?.email||'';
      const configuredAppUrl=String(process.env.APP_URL||'').trim().replace(/\/+$/,'');
      const originUrl=configuredAppUrl||req.get('origin')||`${req.protocol}://${req.get('host')||''}`;
      const resetDispatch=await issuePasswordResetToken(recoveryDb,{user,email,originUrl,note:data.note}).catch(()=>({emailSent:false}));
      if(links.length&&!resetDispatch.emailSent){
        const empId=links[0].employee_id;
        const oneHourAgo=new Date(Date.now()-60*60*1000).toISOString();
        const recent=await recoveryDb.query("SELECT id FROM helpdesk_tickets WHERE company_id=? AND employee_id=? AND category='IT & Access' AND subject LIKE 'Password reset requested%' AND status IN ('Open','In Progress') AND created_at>=? LIMIT 1",[user.company_id,empId,oneHourAgo]).catch(()=>[]);
        if(!recent.length){
          await recoveryDb.transaction(async q=>{
            const cnt=await q('SELECT COUNT(*) AS n FROM helpdesk_tickets WHERE company_id=?',[user.company_id]);
            const ticketNum=`TKT-${String(Number(cnt[0]?.n||0)+1).padStart(4,'0')}`;
            const desc=`Self-service password reset requested from the sign-in page for username "${user.username}".${data.note?`\n\nUser note: ${data.note}`:''}`;
            await q("INSERT INTO helpdesk_tickets(id,company_id,ticket_number,employee_id,category,priority,subject,description,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'Open',?,?)",[randomUUID(),user.company_id,ticketNum,empId,'IT & Access','High',`Password reset requested (${user.username})`,desc,nowIso,nowIso]);
          }).catch(()=>{});
        }
      }
     }catch(error){console.error('Password recovery request failed',error.code||'internal_error')}
    }
    res.json({ok:true,message:'If an active account matches that username or work email, a 30-minute reset code has been sent via email (or routed to HR / IT Administration if email is not yet configured).'});
  }));
  const buildBootstrapPayload=async req=>{const scoped=requestScopedDb(db,req.user);const rows=await scoped.query('SELECT id,name FROM companies WHERE id=?',[req.user.company_id]);const links=await scoped.query('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=?',[req.user.id,req.user.company_id]);const enrichedCompanies=await loadAuthorizedCompanies(db,req.user);const defaultBranding={logoDataUrl:null,shortLogoDataUrl:null,whiteLabel:false,updatedAt:null};const activeBranding=enrichedCompanies.find(x=>x.id===req.user.company_id)?.branding||defaultBranding;const company=rows[0]?{...rows[0],branding:activeBranding}:null;const mfaStatus=await resolveScopedUserMfaStatus(db,req.user);return {user:{id:req.user.id,displayName:req.user.display_name,role:req.user.role,roles:req.user.roles,permissions:req.user.permissions,sitePermissions:req.user.sitePermissions,hasEmployee:links.length>0,mfaEnabled:mfaStatus.enabled,mfaPolicy:mfaStatus.mfaPolicy,mfaRequired:mfaStatus.policyRequiresMfa,mfaSetupRecommended:mfaStatus.mfaEnforcementRequired,mfaEnforcementRequired:mfaStatus.mfaEnforcementRequired},company,features:req.features,moduleFlags:req.moduleState?.list||[],categories:MODULE_CATEGORIES,homeCompanyId:req.user.home_company_id,companies:enrichedCompanies,previewData}};
  app.get('/api/me',auth,wrap(async(req,res)=>res.json(await buildBootstrapPayload(req))));
  app.get('/api/session/bootstrap',auth,wrap(async(req,res)=>res.json(await buildBootstrapPayload(req))));
  app.post('/api/logout',wrap(async(req,res)=>{const tok=cookieValue(req);try{if(tok)await revokeSessionByHash(db,tokenHash(tok))}finally{clearSessionCookie(req,res)}res.status(204).end()}));
  app.get('/api/employees',auth,canAtSiteRead('people.read'),wrap(async(req,res)=>{
    const today=new Date().toISOString().slice(0,10);
    const legacyDirectory=rows=>{if(rows.length>2000)return res.status(409).json({code:'PAYLOAD_TOO_LARGE',error:'Employee list exceeds the legacy limit. Use the paginated directory.'});res.set('X-Total-Count',String(rows.length));res.set('X-Truncated','false');return res.json(rows)};
    if(req.siteScope!==null){
      if(!['sqlite','mssql'].includes(db.provider))throw Object.assign(new Error('Site-scoped directory requires a verified provider.'),{status:409});
      const now=new Date().toISOString(),marks=req.siteScope.map(()=>'?').join(',');
      const scoped=requestScopedDb(db,req.user);
      const tzMap=await loadEffectiveSiteDayMap(scoped.query,req.user.company_id,now);
      const sDay=siteLocalDayExpr('s.id',tzMap),sxDay=siteLocalDayExpr('sx.id',tzMap);
      const sql=`SELECT e.id,e.employee_number,e.display_name,e.email,e.status,em.start_date AS hire_date,s.name AS site_name,dp.name AS department_name,dg.name AS designation_name FROM employees e JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id JOIN employments em ON em.id=a.employment_id AND em.company_id=a.company_id LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=e.company_id LEFT JOIN org_masters dg ON dg.id=a.designation_id AND dg.company_id=e.company_id WHERE e.company_id=? AND a.site_id IN (${marks}) AND a.effective_from<=${sDay.sql} AND (a.effective_to IS NULL OR a.effective_to>=${sDay.sql}) AND em.start_date<=${sDay.sql} AND (em.end_date IS NULL OR em.end_date>=${sDay.sql}) AND (SELECT COUNT(*) FROM employee_assignments x JOIN sites sx ON sx.id=x.site_id AND sx.company_id=x.company_id WHERE x.company_id=e.company_id AND x.employee_id=e.id AND x.effective_from<=${sxDay.sql} AND (x.effective_to IS NULL OR x.effective_to>=${sxDay.sql}))=1 ORDER BY e.display_name LIMIT 500`;
      return legacyDirectory(await scoped.query(sql.replace('LIMIT 500','LIMIT 2001'),[req.user.company_id,...req.siteScope,...sDay.params,...sDay.params,...sDay.params,...sDay.params,...sxDay.params,...sxDay.params]));
    }
    legacyDirectory(await requestScopedDb(db,req.user).query("SELECT e.id,e.employee_number,e.display_name,e.email,e.status,e.access_mode,e.whatsapp_number,e.biometric_code,e.default_shift_master_id,em.start_date AS hire_date,s.name AS site_name,dp.name AS department_name,dg.name AS designation_name FROM employees e LEFT JOIN employments em ON em.id=(SELECT em2.id FROM employments em2 WHERE em2.employee_id=e.id AND em2.company_id=e.company_id ORDER BY CASE WHEN em2.start_date<=? AND (em2.end_date IS NULL OR em2.end_date>=?) THEN 0 WHEN em2.end_date IS NULL THEN 1 ELSE 2 END, em2.start_date DESC LIMIT 1) LEFT JOIN employee_assignments a ON a.id=(SELECT a2.id FROM employee_assignments a2 WHERE a2.employment_id=em.id ORDER BY CASE WHEN a2.effective_from<=? AND (a2.effective_to IS NULL OR a2.effective_to>=?) THEN 0 WHEN a2.effective_to IS NULL THEN 1 ELSE 2 END, a2.effective_from DESC LIMIT 1) LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id LEFT JOIN org_masters dp ON dp.id=a.department_id LEFT JOIN org_masters dg ON dg.id=a.designation_id WHERE e.company_id=? ORDER BY e.display_name,e.id LIMIT 2001",[today,today,today,today,req.user.company_id]));
  }));
  app.post('/api/employees',auth,can('people.write'),wrap(async(req,res)=>{
    const data=employee.parse(req.body),id=randomUUID(),now=new Date().toISOString();
    const names=resolveEmployeeName(data);
    const dobInfo=parseDobAndBirthday(data);
    const hireDate=data.hireDate||data.startDate||now.slice(0,10);
    const initialStatus=data.accessMode==='preboarding_doj'?'Preboarding':'Active';
    let assignedCode=data.employeeNumber;
    await requestScopedDb(db,req.user).transaction(async q=>{
      if(!assignedCode){
        const series=await nextAvailableEmployeeCode(q,req.user.company_id);
        assignedCode=series.previewCode;
      }else{
        const dup=await q('SELECT id FROM employees WHERE company_id=? AND LOWER(employee_number)=LOWER(?)',[req.user.company_id,assignedCode]);
        if(dup.length)throw Object.assign(new Error(`Employee code ${assignedCode} is already in use.`),{status:409});
      }
      if(data.defaultShiftMasterId){
        const sm=await q('SELECT id FROM shift_masters WHERE id=? AND company_id=?',[data.defaultShiftMasterId,req.user.company_id]);
        if(!sm.length)throw Object.assign(new Error('Default shift master not found.'),{status:404});
      }
      await q(
        'INSERT INTO employees(id,company_id,employee_number,first_name,last_name,display_name,email,phone,whatsapp_number,work_mode_default,access_mode,default_shift_master_id,biometric_code,date_of_birth,birthday_mmdd,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [id,req.user.company_id,assignedCode,names.firstName,names.lastName,names.displayName,data.email,data.phone||null,data.whatsappNumber||data.phone||null,data.workModeDefault||null,data.accessMode||'ess_now',data.defaultShiftMasterId||null,data.biometricCode||null,dobInfo.dateOfBirth,dobInfo.birthdayMmdd,initialStatus,now]
      );
      await advanceEmployeeCodeSeriesIfNeeded(q,req.user.company_id,assignedCode);
      await createEmployment(q,req.user,id,{...data,hireDate,siteId:data.siteId||await defaultSiteFor(q,req.user.company_id)});
      await initializePreboardingForEmployee(q,req.user.company_id,id);
      await audit(q,req.user,'employee.created',id);
    });
    res.status(201).json({id,employeeNumber:assignedCode,displayName:names.displayName,status:initialStatus,accessMode:data.accessMode||'ess_now'});
  }));
  app.post('/api/admin-users',auth,can('access.admins'),wrap(async(req,res)=>{const data=z.object({username:text(3,100),displayName:text(1,150),password:z.string().refine(validatePassword,'Password does not meet requirements.'),roles:z.array(z.enum(['hr_admin','attendance_admin','system_admin'])).min(1).max(3).default(['hr_admin','attendance_admin'])}).parse(req.body);if(data.roles.some(role=>!req.user.roles.includes(role)))return res.status(403).json({error:'You can only grant administrator roles you hold in this company.'});const id=randomUUID();await requestScopedDb(db,req.user).transaction(async q=>{await q('INSERT INTO users(id,company_id,username,display_name,password_hash,role) VALUES(?,?,?,?,?,?)',[id,req.user.company_id,data.username.toLowerCase(),data.displayName,hashPassword(data.password),'admin']);for(const role of new Set(data.roles))await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),id,req.user.company_id,role,new Date().toISOString(),req.user.id]);await audit(q,req.user,'admin.created',id)});res.status(201).json({id})}));
  app.get('/api/leave/calendar',auth,can('leave.read'),wrap(async(req,res)=>{const calendar=await requestScopedDb(db,req.user).query('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?',[req.user.company_id]);const holidays=await requestScopedDb(db,req.user).query('SELECT id,holiday_date,name FROM leave_holidays WHERE company_id=? ORDER BY holiday_date',[req.user.company_id]);res.json({weeklyOffDays:calendar.length?JSON.parse(calendar[0].weekly_off_days):null,holidays})}));
  app.put('/api/leave/calendar',auth,can('leave.admin'),wrap(async(req,res)=>{const data=z.object({weeklyOffDays:z.array(z.number().int().min(0).max(6)).max(7)}).parse(req.body);const days=JSON.stringify([...new Set(data.weeklyOffDays)].sort());await requestScopedDb(db,req.user).transaction(async q=>{const rows=await q('SELECT company_id FROM leave_calendars WHERE company_id=?',[req.user.company_id]);if(rows.length)await q('UPDATE leave_calendars SET weekly_off_days=? WHERE company_id=?',[days,req.user.company_id]);else await q('INSERT INTO leave_calendars(company_id,weekly_off_days) VALUES(?,?)',[req.user.company_id,days]);await audit(q,req.user,'leave.calendar_updated',req.user.company_id)});res.status(204).end()}));
  app.post('/api/leave/holidays',auth,can('leave.admin'),wrap(async(req,res)=>{const data=z.object({date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),name:text(1,150)}).parse(req.body);try{calculateLeaveDays({from:data.date,to:data.date,weeklyOffDays:[],holidays:[]})}catch{return res.status(400).json({error:'Invalid date.'})}const id=randomUUID();await requestScopedDb(db,req.user).transaction(async q=>{await q('INSERT INTO leave_holidays(id,company_id,holiday_date,name) VALUES(?,?,?,?)',[id,req.user.company_id,data.date,data.name]);await audit(q,req.user,'leave.holiday_created',id)});res.status(201).json({id})}));
  app.post('/api/leave/holidays/bulk',auth,can('leave.admin'),wrap(async(req,res)=>{
    const data=z.object({holidays:z.array(z.object({date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),name:text(1,150)})).min(1).max(40)}).parse(req.body);
    let added=0,skipped=0;
    await requestScopedDb(db,req.user).transaction(async q=>{
      const existing=new Set((await q('SELECT holiday_date FROM leave_holidays WHERE company_id=?',[req.user.company_id])).map(r=>r.holiday_date));
      for(const h of data.holidays){
        try{calculateLeaveDays({from:h.date,to:h.date,weeklyOffDays:[],holidays:[]})}catch{throw Object.assign(new Error(`Invalid date: ${h.date}`),{status:400})}
        if(existing.has(h.date)){skipped++;continue}
        const id=randomUUID();
        await q('INSERT INTO leave_holidays(id,company_id,holiday_date,name) VALUES(?,?,?,?)',[id,req.user.company_id,h.date,h.name]);
        await audit(q,req.user,'leave.holiday_created',id);
        existing.add(h.date);added++;
      }
    });
    res.status(201).json({added,skipped});
  }));
  app.delete('/api/leave/holidays/:id',auth,can('leave.admin'),wrap(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    await requestScopedDb(db,req.user).transaction(async q=>{
      const rows=await q('SELECT id FROM leave_holidays WHERE id=? AND company_id=?',[id,req.user.company_id]);
      if(!rows.length)throw Object.assign(new Error('Holiday not found.'),{status:404});
      if(db.provider==='mssql')await q('EXEC dbo.inattend_delete_leave_holiday ?, ?',[id,req.user.company_id]);
      else await q('DELETE FROM leave_holidays WHERE id=? AND company_id=?',[id,req.user.company_id]);
      await audit(q,req.user,'leave.holiday_deleted',id);
    });
    res.status(204).end();
  }));
  app.get('/api/leave/requests',auth,canAtSiteRead('leave.read'),wrap(async(req,res)=>{
    const scope=req.siteScope,filter=scope?` AND EXISTS (SELECT 1 FROM employee_assignments a WHERE a.company_id=r.company_id AND a.employee_id=r.employee_id AND a.site_id IN (${scope.map(()=>'?').join(',')}) AND a.effective_from<=r.start_date AND (a.effective_to IS NULL OR a.effective_to>=r.end_date) AND NOT EXISTS (SELECT 1 FROM employee_assignments x WHERE x.company_id=a.company_id AND x.employee_id=a.employee_id AND x.id<>a.id AND x.effective_from<=r.end_date AND (x.effective_to IS NULL OR x.effective_to>=r.start_date)))`:'';
    const baseSelect=`SELECT r.id,r.employee_id,e.display_name,r.start_date,r.end_date,r.leave_days,r.reason,r.status,r.approval_stage,r.requires_l2,r.l1_approved_at,r.escalated_at,r.submitted_at,r.decision_reason,r.decided_at,t.name AS leave_type FROM leave_requests r LEFT JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id`;
    if(String(req.query.paged||'')==='1'||String(req.query.paged||'')==='true'){
      const parsed=z.object({
        page:z.coerce.number().int().min(1).max(1000).optional().default(1),
        pageSize:z.coerce.number().int().min(1).max(200).optional().default(25),
        status:z.enum(['All','Pending','L1 Approved','Approved','Rejected','Cancelled']).optional().default('All'),
        q:z.string().max(120).optional().default('')
      }).parse(req.query);
      const where=[`r.company_id=?${filter}`];
      const params=[req.user.company_id,...(scope||[])];
      if(parsed.status!=='All'){where.push('r.status=?');params.push(parsed.status)}
      if(parsed.q.trim()){
        const like=`%${parsed.q.trim().toLowerCase()}%`;
        where.push("(LOWER(e.display_name) LIKE ? OR LOWER(COALESCE(t.name,'')) LIKE ? OR LOWER(r.reason) LIKE ?)");
        params.push(like,like,like);
      }
      const whereSql=where.join(' AND ');
      const offset=(parsed.page-1)*parsed.pageSize;
      const [cntRows,items]=await Promise.all([
        requestScopedDb(db,req.user).query(`SELECT COUNT(*) AS count FROM leave_requests r LEFT JOIN leave_types t ON t.id=r.leave_type_id AND t.company_id=r.company_id JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE ${whereSql}`,params),
        requestScopedDb(db,req.user).query(`${baseSelect} WHERE ${whereSql} ORDER BY r.submitted_at DESC LIMIT ? OFFSET ?`,[...params,parsed.pageSize,offset])
      ]);
      const total=Number(cntRows[0]?.count??0);
      return res.json({items,total,page:parsed.page,pageSize:parsed.pageSize,pages:Math.max(1,Math.ceil(total/parsed.pageSize))});
    }
    res.json(await requestScopedDb(db,req.user).query(`${baseSelect} WHERE r.company_id=?${filter} ORDER BY r.submitted_at DESC LIMIT 500`,[req.user.company_id,...(scope||[])]));
  }));
  app.post('/api/leave/requests',auth,canAtSite('leave.admin'),wrap(async(req,res)=>{const data=z.object({employeeId:z.string().uuid(),from:z.string(),to:z.string(),reason:text(1,500),leaveTypeId:z.string().uuid().optional().or(z.literal('').transform(()=>undefined))}).parse(req.body);const id=randomUUID();await requestScopedDb(db,req.user).transaction(async q=>{await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);const employeeRows=await q('SELECT id FROM employees WHERE id=? AND company_id=? AND status=?',[data.employeeId,req.user.company_id,'Active']);if(!employeeRows.length)throw Object.assign(new Error('Employee not found.'),{status:404});await assertEmployeeSiteRange(q,req.user.company_id,data.employeeId,data.from,data.to,req.siteScope);await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);const calendars=await q('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?',[req.user.company_id]);if(!calendars.length)throw Object.assign(new Error('Configure weekly offs before requesting leave.'),{status:400});const holidays=await q('SELECT holiday_date FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=?',[req.user.company_id,data.from,data.to]);const optional=await q('SELECT h.holiday_date,h.category FROM optional_holidays h JOIN holiday_requests r ON r.holiday_id=h.id AND r.company_id=h.company_id WHERE r.company_id=? AND r.employee_id=? AND r.status=? AND h.holiday_date>=? AND h.holiday_date<=?',[req.user.company_id,data.employeeId,'Approved',data.from,data.to]);const config={from:data.from,to:data.to,weeklyOffDays:JSON.parse(calendars[0].weekly_off_days),holidays:[...holidays.map(x=>({date:x.holiday_date,type:'mandatory'})),...optional.map(x=>({date:x.holiday_date,type:x.category,approvedForEmployee:true}))]};config.weeklyOffByDate=await employeeWeeklyOffByDate(q,req.user.company_id,data.employeeId,data.from,data.to);let result;try{result=calculateLeaveDays(config)}catch(error){throw Object.assign(new Error(error.message),{status:400})}if(!result.leaveDays)throw Object.assign(new Error('The period contains no leave days.'),{status:400});if(data.from.slice(0,4)!==data.to.slice(0,4))throw Object.assign(new Error('Split leave that crosses the leave year into two requests.'),{status:400});const typeId=await checkRequestType(q,req.user,data.employeeId,data.leaveTypeId,result.leaveDays);await q('INSERT INTO leave_requests(id,company_id,employee_id,start_date,end_date,leave_days,reason,calendar_snapshot,status,submitted_by,submitted_at,leave_type_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[id,req.user.company_id,data.employeeId,data.from,data.to,result.leaveDays,data.reason,JSON.stringify({config,days:result.days}),'Pending',req.user.id,new Date().toISOString(),typeId]);await audit(q,req.user,'leave.requested',id)});res.status(201).json({id})}));
  app.post('/api/leave/requests/:id/decision',auth,canAtSite('leave.admin'),wrap(async(req,res)=>{const data=z.object({decision:z.enum(['Approved','Rejected']),reason:text(1,500)}).parse(req.body);let notifyMeta=null;await requestScopedDb(db,req.user).transaction(async q=>{await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);const rows=await q('SELECT r.employee_id,r.start_date,r.end_date,r.status,r.submitted_by,r.leave_days,e.display_name,e.email FROM leave_requests r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.id=? AND r.company_id=?',[req.params.id,req.user.company_id]);if(!rows.length)throw Object.assign(new Error('Request not found.'),{status:404});const record=rows[0];await assertEmployeeSiteRange(q,req.user.company_id,record.employee_id,record.start_date,record.end_date,req.siteScope);if(record.status!=='Pending'&&record.status!=='L1 Approved')throw Object.assign(new Error('Request has already been decided.'),{status:409});const own=await q('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=?',[req.user.id,req.user.company_id]);if(record.submitted_by===req.user.id||(own.length&&own[0].employee_id===record.employee_id))throw Object.assign(new Error('A different administrator must decide this request.'),{status:403});if(data.decision==='Approved'){await assertLeavePeriodOpen(q,req.user.company_id,record);const overlaps=await q('SELECT id FROM leave_requests WHERE company_id=? AND employee_id=? AND status=? AND start_date<=? AND end_date>=?',[req.user.company_id,record.employee_id,'Approved',record.end_date,record.start_date]);if(overlaps.length)throw Object.assign(new Error('An approved request overlaps this period.'),{status:409});await debitTrackedBalance(q,req.user,req.params.id,record.employee_id,Number(record.leave_days))}await q('UPDATE leave_requests SET status=?,approval_stage=?,decided_by=?,decided_at=?,decision_reason=? WHERE id=? AND company_id=?',[data.decision,'Completed',req.user.id,new Date().toISOString(),data.reason,req.params.id,req.user.company_id]);await audit(q,req.user,'leave.'+data.decision.toLowerCase(),req.params.id);notifyMeta={name:record.display_name,email:record.email,from:record.start_date,to:record.end_date,days:record.leave_days}});if(notifyMeta){triggerTransactionalEvent(requestScopedDb(db,req.user),req.user.company_id,'leave_decision',{tenantId:req.user.tenant_id||req.user.home_company_id||req.user.company_id,subject:`Leave ${data.decision}: ${notifyMeta.name} (${notifyMeta.from} to ${notifyMeta.to})`,summary:`${notifyMeta.name}'s ${notifyMeta.days}-day leave request (${notifyMeta.from} to ${notifyMeta.to}) was ${data.decision.toLowerCase()}. Note: ${data.reason}`,recipientEmail:notifyMeta.email||undefined,payload:{requestId:req.params.id,decision:data.decision,days:notifyMeta.days}}).catch(()=>{})}res.status(204).end()}));
  app.get('/api/punches',auth,canAtSiteRead('attendance.read'),wrap(async(req,res)=>{
    const scoped=requestScopedDb(db,req.user);
    if(req.siteScope!==null&&db.provider!=='sqlite'){
      const rows=await scoped.query('SELECT punches.id,punches.employee_id,punches.occurred_at,punches.direction,punches.source,CASE WHEN punches.selfie_data IS NOT NULL OR punches.selfie_object_key IS NOT NULL THEN 1 ELSE 0 END AS has_selfie,employees.display_name,employees.employee_number FROM punches JOIN employees ON employees.id=punches.employee_id AND employees.company_id=punches.company_id WHERE punches.company_id=? ORDER BY punches.occurred_at DESC,punches.id DESC LIMIT 500',[req.user.company_id]);
      const out=[];
      for(const row of rows){
        try{await assertEmployeeSiteInstant(scoped.query,req.user.company_id,row.employee_id,row.occurred_at,req.siteScope);const {employee_id:_,...item}=row;out.push(item);if(out.length>=100)break;}catch(err){if(err.status!==404)throw err}
      }
      return res.json(out);
    }
    const filter=req.siteScope===null?null:siteInstantPredicate('punches.company_id','punches.employee_id','punches.occurred_at',req.siteScope);
    res.json(await scoped.query(`SELECT punches.id,punches.occurred_at,punches.direction,punches.source,CASE WHEN punches.selfie_data IS NOT NULL OR punches.selfie_object_key IS NOT NULL THEN 1 ELSE 0 END AS has_selfie,employees.display_name,employees.employee_number FROM punches JOIN employees ON employees.id=punches.employee_id AND employees.company_id=punches.company_id WHERE punches.company_id=? ${filter?`AND (${filter.sql})`:''} ORDER BY punches.occurred_at DESC,punches.id DESC LIMIT 100`,[req.user.company_id,...(filter?.params||[])]));
  }));
  app.post('/api/punches',auth,canAtSite('attendance.write'),wrap(async(req,res)=>{const data=punch.parse(req.body),id=randomUUID();if(new Date(data.occurredAt).getTime()>Date.now()+60000)return res.status(400).json({error:'Punch time cannot be in the future.'});await requestScopedDb(db,req.user).transaction(async q=>{const rows=await q('SELECT id FROM employees WHERE id=? AND company_id=? AND status=?',[data.employeeId,req.user.company_id,'Active']);if(!rows.length)throw Object.assign(new Error('Employee not found.'),{status:404});const instant=new Date(data.occurredAt).toISOString();await assertEmployeeSiteInstant(q,req.user.company_id,data.employeeId,instant,req.siteScope);await q('INSERT INTO punches(id,company_id,employee_id,occurred_at,direction,source,created_at) VALUES(?,?,?,?,?,?,?)',[id,req.user.company_id,data.employeeId,instant,data.direction,'Manual',new Date().toISOString()]);await audit(q,req.user,'punch.recorded',id)});res.status(201).json({id})}));
  app.get('/api/devices/directory',auth,canAtSite('devices.manage','kiosk.manage'),wrap(async(req,res)=>{
    const c=req.user.company_id,scope=req.siteScope;
    const siteFilter=scope?` AND id IN (${scope.map(()=>'?').join(',')})`:'';
    const sites=await requestScopedDb(db,req.user).query(`SELECT id,code,name,time_zone FROM sites WHERE company_id=? AND status='Active'${siteFilter} ORDER BY code,name LIMIT 500`,[c,...(scope||[])]);
    const empFilter=scope?` AND EXISTS (SELECT 1 FROM employee_assignments a WHERE a.company_id=e.company_id AND a.employee_id=e.id AND a.site_id IN (${scope.map(()=>'?').join(',')}) AND a.effective_to IS NULL)`:'';
    const employees=await requestScopedDb(db,req.user).query(`SELECT e.id,e.employee_number,e.display_name,e.status,(SELECT a.site_id FROM employee_assignments a WHERE a.company_id=e.company_id AND a.employee_id=e.id ORDER BY a.effective_from DESC LIMIT 1) AS site_id FROM employees e WHERE e.company_id=?${empFilter} ORDER BY e.display_name,e.employee_number LIMIT 2000`,[c,...(scope||[])]);
    res.json({sites,employees});
  }));
  app.get('/api/devices',auth,canAtSite('devices.manage'),wrap(async(req,res)=>{const scope=req.siteScope,where=scope?` AND d.site_id IN (${scope.map(()=>'?').join(',')})`:'',logCutoff=scope?' AND (d.site_access_from IS NULL OR l.received_at>=d.site_access_from)':'',heartbeatCutoff=scope?' AND (d.site_access_from IS NULL OR h.received_at>=d.site_access_from)':'';res.json(await requestScopedDb(db,req.user).query(`SELECT d.id,d.code,d.name,d.vendor,d.connection_method,d.serial_number,d.model_name,d.tz_offset,d.connection_config_json,d.site_id,d.site_access_from,d.created_at,(SELECT MAX(l.received_at) FROM device_event_log l WHERE l.device_id=d.id AND l.company_id=d.company_id${logCutoff}) AS last_event_at,(SELECT h.received_at FROM device_heartbeats h WHERE h.device_id=d.id AND h.company_id=d.company_id${heartbeatCutoff}) AS last_heartbeat_at,(SELECT COUNT(*) FROM device_event_log l WHERE l.device_id=d.id AND l.company_id=d.company_id AND l.status IN ('unmapped','rejected')${logCutoff}) AS attention_events,(SELECT COUNT(*) FROM device_credentials c WHERE c.device_id=d.id AND c.company_id=d.company_id) AS has_credential FROM devices d WHERE d.company_id=?${where} ORDER BY d.name LIMIT 500`,[req.user.company_id,...(scope||[])]))}));
  app.post('/api/devices',auth,canAtSite('devices.manage'),wrap(async(req,res)=>{const data=device.parse(req.body),id=randomUUID();if(data.siteId&&!['sqlite','mssql'].includes(db.provider))throw Object.assign(new Error('Site-bound devices require a verified provider.'),{status:409});await db.scopedTransaction(req.user,async q=>{if(req.siteScope&&!req.siteScope.includes(data.siteId))throw Object.assign(new Error('Site not found.'),{status:404});if(data.siteId&&!(await q('SELECT id FROM sites WHERE id=? AND company_id=? AND status=?',[data.siteId,req.user.company_id,'Active'])).length)throw Object.assign(new Error('Site not found.'),{status:404});await q('INSERT INTO devices(id,company_id,code,name,vendor,connection_method,serial_number,model_name,tz_offset,connection_config_json,created_at,site_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[id,req.user.company_id,data.code,data.name,data.vendor,data.connectionMethod||'rest_api',data.serialNumber||null,data.modelName||null,data.tzOffset||'+05:30',data.connectionConfig?JSON.stringify(data.connectionConfig):null,new Date().toISOString(),data.siteId||null]);await audit(q,req.user,'device.registered',id)});res.status(201).json({id})}));
  app.patch('/api/devices/:id/connection',auth,canAtSite('devices.manage'),wrap(async(req,res)=>{const d=z.object({vendor:text(1,100).optional(),connectionMethod:z.enum(CONNECTION_METHODS).optional(),serialNumber:z.string().trim().max(100).nullable().optional(),modelName:z.string().trim().max(100).nullable().optional(),tzOffset:z.string().trim().regex(/^[+-]\d{2}:\d{2}$/,'Use UTC offset format like +05:30').optional(),connectionConfig:deviceConfigSchema}).strict().parse(req.body);await db.scopedTransaction(req.user,async q=>{const cur=await assertDeviceSite(q,req.user.company_id,req.params.id,req.siteScope);const rows=await q('SELECT vendor,connection_method,serial_number,model_name,tz_offset,connection_config_json FROM devices WHERE id=? AND company_id=?',[cur.id,req.user.company_id]);const r=rows[0];await q('UPDATE devices SET vendor=?,connection_method=?,serial_number=?,model_name=?,tz_offset=?,connection_config_json=? WHERE id=? AND company_id=?',[d.vendor??r.vendor,d.connectionMethod??r.connection_method,d.serialNumber!==undefined?(d.serialNumber||null):r.serial_number,d.modelName!==undefined?(d.modelName||null):r.model_name,d.tzOffset??r.tz_offset,d.connectionConfig!==undefined?JSON.stringify(d.connectionConfig):r.connection_config_json,cur.id,req.user.company_id]);await audit(q,req.user,'device.connection_updated',cur.id)});res.status(204).end()}));
  app.post('/api/devices/:id/site',auth,can('devices.manage'),wrap(async(req,res)=>{if(!['sqlite','mssql'].includes(db.provider))throw Object.assign(new Error('Assigning device sites requires a verified provider.'),{status:409});const data=z.object({siteId:z.string().uuid(),reason:text(1,500)}).strict().parse(req.body);await db.scopedTransaction(req.user,async q=>{await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);const current=await assertDeviceSite(q,req.user.company_id,req.params.id,null);if(current.site_id)throw Object.assign(new Error('This device already has a site; register another device for a different site.'),{status:409});const site=await q('SELECT id FROM sites WHERE id=? AND company_id=? AND status=?',[data.siteId,req.user.company_id,'Active']);if(!site.length)throw Object.assign(new Error('Site not found.'),{status:404});const now=new Date().toISOString(),last=await q('SELECT MAX(received_at) AS at FROM device_event_log WHERE company_id=? AND device_id=?',[req.user.company_id,req.params.id]),accessFrom=new Date(Math.max(Date.parse(now),Date.parse(last[0].at||now))+1).toISOString();await q('INSERT INTO device_site_bindings(id,company_id,device_id,site_id,reason,created_at,created_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),req.user.company_id,req.params.id,data.siteId,data.reason,now,req.user.id]);await q('UPDATE devices SET site_id=?,site_access_from=? WHERE id=? AND company_id=?',[data.siteId,accessFrom,req.params.id,req.user.company_id]);if(db.provider==='mssql')await q('EXEC dbo.inattend_revoke_device_credential ?, ?',[req.params.id,req.user.company_id]);else await q('DELETE FROM device_credentials WHERE device_id=? AND company_id=?',[req.params.id,req.user.company_id]);await audit(q,req.user,'device.site_assigned',req.params.id)});res.status(204).end()}));
  app.post('/api/devices/:id/credential',auth,canAtSite('devices.manage'),wrap(async(req,res)=>{const token=newToken();await db.scopedTransaction(req.user,async q=>{await assertDeviceSite(q,req.user.company_id,req.params.id,req.siteScope);if(db.provider==='mssql')await q('EXEC dbo.inattend_revoke_device_credential ?, ?',[req.params.id,req.user.company_id]);else await q('DELETE FROM device_credentials WHERE device_id=? AND company_id=?',[req.params.id,req.user.company_id]);await q('INSERT INTO device_credentials(device_id,company_id,token_hash,created_at) VALUES(?,?,?,?)',[req.params.id,req.user.company_id,tokenHash(token),new Date().toISOString()]);await audit(q,req.user,'device.credential_rotated',req.params.id)});res.status(201).json({token})}));
  app.post('/api/devices/:id/credential/revoke',auth,canAtSite('devices.manage'),wrap(async(req,res)=>{if(!['sqlite','mssql'].includes(db.provider))throw Object.assign(new Error('Credential revocation requires a verified provider.'),{status:409});const data=z.object({reason:text(1,500)}).strict().parse(req.body);await db.scopedTransaction(req.user,async q=>{await assertDeviceSite(q,req.user.company_id,req.params.id,req.siteScope);const existing=await q('SELECT device_id FROM device_credentials WHERE device_id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!existing.length)throw Object.assign(new Error('The device has no active credential.'),{status:409});if(db.provider==='mssql')await q('EXEC dbo.inattend_revoke_device_credential ?, ?',[req.params.id,req.user.company_id]);else await q('DELETE FROM device_credentials WHERE device_id=? AND company_id=?',[req.params.id,req.user.company_id]);await q('INSERT INTO device_credential_revocations(id,company_id,device_id,reason,revoked_at,revoked_by) VALUES(?,?,?,?,?,?)',[randomUUID(),req.user.company_id,req.params.id,data.reason,new Date().toISOString(),req.user.id]);await audit(q,req.user,'device.credential_revoked',req.params.id)});res.status(204).end()}));
  app.get('/api/devices/:id/credential/revocations',auth,canAtSite('devices.manage'),wrap(async(req,res)=>{const read=async q=>{const device=await assertDeviceSite(q,req.user.company_id,req.params.id,req.siteScope),cutoff=req.siteScope&&device.site_access_from;return q(`SELECT id,reason,revoked_at FROM device_credential_revocations WHERE company_id=? AND device_id=?${cutoff?' AND revoked_at>=?':''} ORDER BY revoked_at DESC,id DESC LIMIT 100`,[req.user.company_id,req.params.id,...(cutoff?[cutoff]:[])])};res.json(await db.scopedTransaction(req.user,read))}));
  registerDeviceEvents(app,{db,auth,can,canAtSite,wrap,audit});
  app.get('/api/attendance-summary',auth,canAtSiteRead('attendance.read'),wrap(async(req,res)=>{
    const employeeId=z.string().uuid().parse(req.query.employeeId),date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(req.query.date),start=new Date(`${date}T00:00:00.000Z`);if(!Number.isFinite(start.getTime())||start.toISOString().slice(0,10)!==date)throw Object.assign(new Error('Invalid date.'),{status:400});
    const read=async q=>{const employees=await q('SELECT id FROM employees WHERE id=? AND company_id=?',[employeeId,req.user.company_id]);if(!employees.length)throw Object.assign(new Error('Employee not found.'),{status:404});const assignments=await q('SELECT s.id AS site_id,s.name,COALESCE((SELECT z.time_zone FROM site_time_zones z WHERE z.site_id=s.id AND z.company_id=s.company_id AND z.effective_from<=? ORDER BY z.effective_from DESC LIMIT 1),s.time_zone) AS time_zone FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) ORDER BY a.effective_from DESC',[date,req.user.company_id,employeeId,date,date]);if(assignments.length!==1)throw Object.assign(new Error(req.siteScope?'Employee not found.':'No unambiguous site assignment for this employee on the selected date.'),{status:req.siteScope?404:409});const site=assignments[0];if(req.siteScope&&!req.siteScope.includes(site.site_id))throw Object.assign(new Error('Employee not found.'),{status:404});const window=siteDay(date,site.time_zone),punches=await q('SELECT id,occurred_at,direction FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id',[req.user.company_id,employeeId,window.from,window.to]);return {date,timeZone:site.time_zone,site:site.name,...summarizePunches(punches),note:'Evidence summary only; shifts and attendance policies are not applied.'}};
    res.json(req.siteScope?await requestScopedDb(db,req.user).transaction(read):await read(requestScopedDb(db,req.user).query));
  }));
  registerSelfService(app,{db,auth,admin,can,wrap,audit});
  registerRegularization(app,{db,auth,can,canAtSite,wrap,audit});
  registerRegularizationPolicy(app,{db,auth,can,wrap,audit});
  registerSiteAttendance(app,{db,auth,wrap});
  registerRosters(app,{db,auth,can,canAtSite,canAtSiteRead,wrap,audit});
  registerAttendancePolicy(app,{db,auth,can,wrap,audit});
  registerPayrollDrafts(app,{db,auth,can,wrap,audit});
  registerManualPayroll(app,{db,auth,can,canAtSite,wrap,audit});
  registerPayrollPolicy(app,{db,auth,can,canAtSite,wrap,audit});
  registerPayrollReconciliation(app,{db,auth,can,canAtSite,wrap,audit});
  registerPayrollSiteSignoffs(app,{db,auth,can,canAtSite,wrap,audit});
  registerPayrollArrears(app,{db,auth,can,canAtSite,wrap,audit});
  registerMilestones(app,{db,auth,can,wrap,audit});
  registerOptionalHolidays(app,{db,auth,admin,can,wrap,audit});
  registerLeaveBalances(app,{db,auth,admin,can,canAtSite,canAtSiteRead,wrap,audit});
  registerDeviceMappings(app,{db,auth,admin,can,canAtSite,wrap,audit});
  registerDashboards(app,{db,auth,can,wrap,audit});
  registerAccess(app,{db,auth,wrap,audit});
  registerShiftMastersAndOutcomes(app,{db,auth,can,canAtSite,wrap,audit});
  registerOrganization(app,{db,auth,can,canAtSite,canAtSiteRead,wrap,audit});
  registerManagerTeamActions(app,{db,auth,wrap,audit});
  registerModuleFlagRoutes(app,{db,auth,can,wrap,audit});
  registerWeeklyOffResolutionRoutes(app,{db,auth,canAtSite,wrap,audit});
  registerSiteWeeklyOffRoutes(app,{db,auth,can,wrap,audit});
  registerSetupApplyRoutes(app,{db,auth,wrap,audit});
  registerOnboardingProgressRoutes(app,{db,auth,wrap,audit});
  registerOutcomeRoutes(app,{db,auth,can,wrap,audit});
  registerDigestPreviewRoutes(app,{db,auth,can,wrap,requireModule});
  registerDigestConfigRoutes(app,{db,auth,can,wrap,requireModule,audit});
  registerWhatsAppRoutes(app,{db,auth,can,wrap,requireModule,audit});
  registerDigestTestRoutes(app,{db,auth,can,wrap,requireModule,audit});
  registerPreferences(app,{db,auth,wrap});
  registerLeaveAndPayrollEnhancements(app,{db,auth,can,wrap,audit});
  registerSalaryPayroll(app,{db,auth,can,wrap,audit});
  registerPayrollExportTemplates(app,{db,auth,can,wrap,audit});
  registerFieldAndKiosk(app,{db,auth,can,canAtSite,wrap,audit});
  registerStatutoryFinance(app,{db,auth,can,wrap,audit});
  registerAnalyticsAlerts(app,{db,auth,can,wrap,audit});
  registerSecurityGovernance(app,{db,auth,can,wrap,audit});
  registerExtendedHeatmap(app,{db,auth,can,wrap,audit});
  registerWorkplaceSuite(app,{db,auth,can,wrap,audit});
  registerEnterpriseOps(app,{db,auth,can,wrap,audit});
  registerCompensationRevisions(app,{db,auth,can,wrap,audit});
  registerLifecycleCompliance(app,{db,auth,can,wrap,audit});
  registerCustomFieldsRoutes(app,{db,auth,can,wrap,audit});
  registerMappingProfilesRoutes(app,{db,auth,can,wrap,audit});
  registerBatchImportRoutes(app,{db,auth,can,wrap,audit});
  registerCodeMappingsRoutes(app,{db,auth,can,wrap,audit});
  registerConnectionsRoutes(app,{db,auth,can,wrap,audit});
  registerDlqRoutes(app,{db,auth,can,wrap,audit});
  registerExportRoutes(app,{db,auth,can,wrap,audit});
  registerBulkImportsAndBackups(app,{db,auth,can,wrap,audit,limit});
  registerPlantShiftContractors(app,{db,auth,can,canAtSite,wrap,audit});
  registerPayrollLeaveAutomation(app,{db,auth,can,wrap,audit});
  registerSelfieRoutes(app,{db,auth,wrap,requireModule});
  registerPunchReviewRoutes(app,{db,auth,can,wrap,audit,requireModule});
  registerBulkShiftRoutes(app,{db,auth,wrap,audit,requireModule});
  registerQrKioskRoutes(app,{db,auth,wrap,audit,requireModule});
  // Periodic background expired-session pruner (6h cadence, unref'd so shutdown & tests exit immediately)
  if(process.env.NODE_ENV!=='test'){
    const pruneTimer=setInterval(()=>{pruneExpiredSessions(db).then(result=>{if(result.errors.length)console.error(`[inAttend] Session cleanup failed for ${result.errors.length} company(s).`)}).catch(()=>console.error('[inAttend] Session cleanup discovery failed.'))},6*60*60*1000);
    pruneTimer.unref?.();
  }
  app.post('/api/attendance/shift-preview',auth,can('attendance.read'),wrap(async(req,res)=>{const d=z.object({employeeId:z.string().uuid(),shiftStartUtc:z.string().datetime(),shiftEndUtc:z.string().datetime(),captureStartUtc:z.string().datetime(),captureEndUtc:z.string().datetime()}).parse(req.body);const e=await requestScopedDb(db,req.user).query('SELECT id FROM employees WHERE id=? AND company_id=?',[d.employeeId,req.user.company_id]);if(!e.length)return res.status(404).json({error:'Employee not found.'});const normalized={shiftStartUtc:new Date(d.shiftStartUtc).toISOString(),shiftEndUtc:new Date(d.shiftEndUtc).toISOString(),captureStartUtc:new Date(d.captureStartUtc).toISOString(),captureEndUtc:new Date(d.captureEndUtc).toISOString()};try{previewShift({...normalized,punches:[]})}catch(error){return res.status(400).json({error:error.message})}const punches=await requestScopedDb(db,req.user).query('SELECT id,occurred_at,direction FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? AND occurred_at<? ORDER BY occurred_at,id',[req.user.company_id,d.employeeId,normalized.captureStartUtc,normalized.captureEndUtc]);res.json({...previewShift({...normalized,punches}),note:'Preview only. No shift assignment, grace, leave or overtime policy applied.'})}));
  app.get('/api/notifications/summary',auth,wrap(async(req,res)=>{
    const c=req.user.company_id;
    const perms=new Set(req.user.permissions||[]);
    const roles=new Set(req.user.roles||[]);
    const modState=req.moduleState;
    const leaveOn=isFlagActive(modState,'MOD_LEAVE');
    const payrollOn=isFlagActive(modState,'MOD_PAYROLL');
    const periodCloseOn=isFlagActive(modState,'MOD_PERIOD_CLOSE');
    const onDutyOn=isFlagActive(modState,'MOD_ON_DUTY');
    const overtimeOn=isFlagActive(modState,'MOD_OVERTIME');
    const docsOn=isFlagActive(modState,'MOD_DOCUMENTS');
    const devicesOn=isFlagActive(modState,'MOD_BIOMETRIC_HW');
    const helpdeskOn=isFlagActive(modState,'MOD_HELPDESK');
    const expensesOn=isFlagActive(modState,'MOD_EXPENSES_LOANS');
    const salaryOn=payrollOn;
    const notices=[];
    let managerSummary=null;
    const badges={approvals:0,teamLeave:0,hrLeave:0,devices:0,kiosks:0,payroll:0,helpdesk:0,expenses:0,offboarding:0,policies:0,hrPolicies:0,overtime:0};
    const tasks=[];

    const empRows=await requestScopedDb(db,req.user).query('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=?',[req.user.id,c]);
    const myEmpId=empRows[0]?.employee_id||null;

    if(myEmpId&&docsOn){
      tasks.push(Promise.all([
        requestScopedDb(db,req.user).query("SELECT id, version FROM company_policies WHERE company_id=? AND status='Active' AND mandatory=1",[c]).catch(()=>[]),
        requestScopedDb(db,req.user).query('SELECT policy_id, policy_version FROM policy_acknowledgements WHERE company_id=? AND employee_id=?',[c,myEmpId]).catch(()=>[]),
      ]).then(([pols,acks])=>{
        const ackSet=new Set(acks.map(a=>`${a.policy_id}|${a.policy_version}`));
        const unsigned=pols.filter(p=>!ackSet.has(`${p.id}|${p.version}`)).length;
        if(unsigned>0){
          badges.policies=unsigned;
          notices.push({id:'my-pol',text:`${unsigned} mandatory company ${unsigned===1?'policy requires':'policies require'} your digital sign-off`,workspace:'my',page:'documents',params:{tab:'policies'},category:'personal',severity:'warn',meta:'Policy sign-off'});
        }
      }));
    }

    if(myEmpId&&leaveOn){
      const cutoff=new Date(Date.now()-7*86400000).toISOString();
      tasks.push(Promise.all([
        requestScopedDb(db,req.user).query("SELECT COUNT(*) AS count FROM leave_requests WHERE company_id=? AND employee_id=? AND status='Pending'",[c,myEmpId]),
        requestScopedDb(db,req.user).query("SELECT id,status,start_date,decided_at FROM leave_requests WHERE company_id=? AND employee_id=? AND status<>'Pending' AND decided_at IS NOT NULL AND decided_at>=? ORDER BY decided_at DESC LIMIT 8",[c,myEmpId,cutoff]),
      ]).then(([pendR,rows])=>{
        const pendN=Number(pendR[0]?.count||0);
        if(pendN>0)notices.push({id:'my-pending-leave',text:`${pendN} leave request${pendN===1?'':'s'} awaiting manager approval`,workspace:'my',page:'leave',category:'personal',severity:'warn',meta:'My Leave'});
        for(const x of rows)notices.push({id:'my'+x.id,text:`Your leave from ${x.start_date} was ${String(x.status||'').toLowerCase()}`,workspace:'my',page:'leave',category:'personal',severity:x.status==='Rejected'?'bad':undefined,meta:'Leave update'});
      }));
    }

    if(myEmpId&&roles.has('manager'))tasks.push(db.scopedTransaction(req.user,async q=>{
      const linked=await q('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=?',[req.user.id,c]);
      if(!linked.length)throw Object.assign(new Error('Manager account is no longer linked to an employee.'),{status:403});
      const summary=await managerApprovals(q,req.user,modState,linked[0].employee_id);
      if(req.query.includeApprovalItems==='true')summary.items=await managerApprovalItems(q,req.user,modState,linked[0].employee_id);
      return summary;
    }).then(async summary=>{
      managerSummary=summary;badges.approvals=summary.totalPending;badges.teamLeave=summary.allAssigned.leave;
      const labels={leave:'leave',regularizations:'attendance regularization',workModes:'WFH / On-Duty',holidays:'optional holiday',overtime:'overtime',compOff:'comp-off',swaps:'shift swap',expenses:'expense',loans:'loan'};
      for(const [key,label] of Object.entries(labels)){const n=summary.allAssigned[key];if(n)notices.push({id:`mgr-${key}`,text:`${n} ${label} request${n===1?'':'s'} awaiting approval`,count:n,workspace:'manager',page:key==='expenses'||key==='loans'?'team-expenses':'approvals',category:'approvals',severity:'warn',meta:summary.direct[key]<n?'Includes extended or delegated team':'Direct team'});}
    }));

    const canHr=perms.has('people.read')||perms.has('leave.read');
    const canOps=perms.has('attendance.write')||perms.has('payroll.prepare')||perms.has('attendance.read');
    const adminWs=canHr?'hr':canOps?'ops':null;
    if(adminWs){
      if(leaveOn&&perms.has('leave.read')){
        tasks.push(Promise.all([
          requestScopedDb(db,req.user).query('SELECT company_id FROM leave_calendars WHERE company_id=?',[c]),
          requestScopedDb(db,req.user).query("SELECT COUNT(*) AS count FROM leave_requests WHERE company_id=? AND status IN ('Pending','L1 Approved')",[c]),
        ]).then(([calR,lvR])=>{
          if(!calR.length)notices.push({id:'cal',text:'Weekly offs are not configured yet',workspace:adminWs,page:'leave',params:{section:'calendar'},category:'operations',severity:'warn',meta:'Setup required'});
          const pendingLv=Number(lvR[0]?.count||0);
          badges.hrLeave=pendingLv;
          if(pendingLv)notices.push({id:'adm',text:`${pendingLv} organization leave request(s) pending`,workspace:adminWs,page:'leave',category:'approvals',severity:'warn',meta:'Leave queue'});
        }));
      }
      if(salaryOn&&perms.has('payroll.read')){
        tasks.push(requestScopedDb(db,req.user).query("SELECT id,period,status FROM payroll_runs WHERE company_id=? AND status IN ('Draft','Approved') ORDER BY period DESC LIMIT 5",[c]).then(runs=>{
          badges.payroll=runs.length;
          for(const r of runs.slice(0,2))notices.push({id:'payrun-'+r.id,text:`Pay run ${r.period} is ${r.status} and awaiting ${r.status==='Draft'?'approval':'publication'}`,workspace:adminWs,page:'payroll',category:'payroll',severity:'warn',meta:'Salary payroll'});
        }));
      }else if(periodCloseOn&&perms.has('payroll.read')){
        tasks.push(requestScopedDb(db,req.user).query("SELECT id,period,status FROM payroll_period_drafts WHERE company_id=? AND status IN ('Closing','Reopened') ORDER BY period DESC LIMIT 5",[c]).then(drafts=>{
          badges.payroll=drafts.length;
          for(const d of drafts.slice(0,2))notices.push({id:'period-'+d.id,text:`Attendance period ${d.period} is ${d.status}`,workspace:adminWs,page:'payroll',category:'payroll',severity:'warn',meta:'Period closing'});
        }).catch(()=>{}));
      }
      if(overtimeOn&&(perms.has('attendance.write')||perms.has('payroll.prepare'))){
        tasks.push(requestScopedDb(db,req.user).query("SELECT COUNT(*) AS count FROM overtime_approvals WHERE company_id=? AND status='Pending'",[c]).then(r=>{
          badges.overtime=Number(r[0]?.count||0);
        }).catch(()=>{}));
      }
      if(perms.has('people.write')||perms.has('people.read')){
        if(helpdeskOn){
          tasks.push(requestScopedDb(db,req.user).query("SELECT COUNT(*) AS count FROM helpdesk_tickets WHERE company_id=? AND status IN ('Open','In Progress')",[c]).then(r=>{
            badges.helpdesk=Number(r[0]?.count||0);
          }).catch(()=>{}));
        }
        tasks.push(getLifecycleOverviewMetrics(requestScopedDb(db,req.user).query,c).then(lc=>{
          badges.offboarding=lc.activeOffboardings;
          badges.hrPolicies=docsOn?lc.pendingPolicySignoffs:0;
          if(lc.activeOffboardings>0)notices.push({id:'hr-off',text:`${lc.activeOffboardings} employee exit clearance${lc.activeOffboardings>1?'s':''} in progress`,workspace:'hr',page:'offboarding',category:'operations',severity:'warn',meta:'Offboarding & F&F'});
          if(docsOn&&lc.pendingPolicySignoffs>0)notices.push({id:'hr-pol',text:`${lc.pendingPolicySignoffs} pending mandatory policy sign-off(s) across ${lc.pendingPolicyEmployees} employee(s)`,workspace:'hr',page:'policies',category:'operations',severity:'warn',meta:'Policy compliance'});
        }).catch(()=>{}));
      }
      if(expensesOn&&(perms.has('payroll.prepare')||perms.has('payroll.close')||perms.has('payroll.read')||perms.has('people.read'))){
        tasks.push(requestScopedDb(db,req.user).query("SELECT COUNT(*) AS count FROM expense_claims WHERE company_id=? AND status IN ('Pending','Manager Approved')",[c]).then(r=>{
          badges.expenses=Number(r[0]?.count||0);
        }).catch(()=>{}));
      }
    }

    if(devicesOn&&(perms.has('devices.manage')||perms.has('kiosk.manage'))){
      tasks.push(loadAlertSchedulerConfig(requestScopedDb(db,req.user),c).then(cfg=>Promise.all([
        perms.has('devices.manage')?requestScopedDb(db,req.user).query("SELECT COUNT(*) AS count FROM device_event_log WHERE company_id=? AND status IN ('unmapped','rejected')",[c]):Promise.resolve([{count:0}]),
        computeHardwareHealthSnapshot(requestScopedDb(db,req.user),c,{deviceOfflineMinutes:cfg.deviceOfflineMinutes,kioskOfflineMinutes:cfg.kioskOfflineMinutes}),
      ]).then(([r,hw])=>{
        const held=Number(r[0]?.count||0);
        const devOff=hw.devicesOffline||0;
        const kioskOff=hw.kiosksOffline||0;
        badges.devices=held+devOff;
        badges.kiosks=kioskOff;
        if(held)notices.push({id:'held',text:`${held} device punch(es) held for user mapping`,workspace:'system',page:'devices',params:{section:'events'},category:'operations',severity:'bad',meta:'Biometric queue'});
        if(devOff>0&&perms.has('devices.manage'))notices.push({id:'dev-off',text:`${devOff} biometric terminal(s) offline (>${cfg.deviceOfflineMinutes}m without heartbeat)`,workspace:'system',page:'devices',category:'operations',severity:'bad',meta:'Hardware monitor'});
        if(kioskOff>0&&(perms.has('kiosk.manage')||perms.has('devices.manage')))notices.push({id:'kiosk-off',text:`${kioskOff} site kiosk terminal(s) offline`,workspace:'system',page:'kiosk',category:'operations',severity:'warn',meta:'Site kiosk'});
      })));
    }

    if(perms.has('system.read')){
      if(app.locals.setupKeyPresent)notices.push({id:'key',text:'Setup key is still configured on the API',workspace:'system',page:'home',category:'operations',severity:'bad',meta:'Security'});
      if(isFlagActive(modState,'INT_HRIS_SYNC')){
        tasks.push(requestScopedDb(db,req.user).query("SELECT id,name FROM integration_connections WHERE tenant_id=? AND (company_id IS NULL OR company_id=?) AND is_enabled=1 AND last_missing_alert_at IS NOT NULL AND (last_success_at IS NULL OR last_missing_alert_at>=last_success_at)",[req.user.tenant_id||req.user.home_company_id||c,c]).then(miss=>{
          if(miss.length)notices.push({id:'int-missing-'+miss[0].id,text:`${miss.length} SFTP connection(s) overdue for expected inbound file (${miss[0].name})`,workspace:'system',page:'integrations',category:'operations',severity:'warn',meta:'HRIS Integration'});
        }).catch(()=>{}));
      }
    }

    await Promise.all(tasks);
    res.json({notices,badges,managerApprovals:managerSummary});
  }));
  app.use('/api',(_req,res)=>res.status(404).json({error:'Not found.'}));
  app.use((error,_req,res,_next)=>{if(error instanceof z.ZodError)return res.status(400).json({error:error.issues[0]?.message||'Invalid input.'});if(error.status)return res.status(error.status).json({error:error.message,...(error.code?{code:error.code}:{}),...(error.module?{module:error.module}:{}),...(error.blockers?{blockers:error.blockers}:{})});if(String(error.message).includes('Sealed period source is locked'))return res.status(409).json({error:'This change may affect a sealed period. Reopen the period or use an approved adjustment.'});if(['23505','ER_DUP_ENTRY','SQLITE_CONSTRAINT_PRIMARYKEY','SQLITE_CONSTRAINT_UNIQUE'].includes(error.code)||[2601,2627].includes(error.number)||[2601,2627].includes(error.originalError?.info?.number)||String(error.message).includes('UNIQUE constraint failed'))return res.status(409).json({error:'A record with that identifier already exists.'});console.error('Request failed',error.code||'internal_error');res.status(500).json({error:'Unable to complete the request.'})});
  return app;
}
