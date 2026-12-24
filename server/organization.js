import {requestScopedDb} from './db-scoped-view.js';
import {employeeWeeklyOffByDate} from './modules/onboarding/siteWeeklyOff.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_TIME_ZONE } from './database.js';
import { summarizePunches } from './domain/attendance.js';
import { siteDay } from './domain/site-time.js';
import { salaryModuleEnabled } from './company-settings.js';
import { maskAccount } from './salary-payroll.js';
import { initializePreboardingForEmployee } from './lifecycle-compliance.js';
import { isEmployeeInManagerSubtree } from './security-governance.js';
import {
  buildEmployeeExtras,
  checkExternalMasterPlacementLock,
  checkExternalMasterProfileLock,
} from './modules/customFields/employeeCustomFieldsHelper.js';
import { loadCompanyBranding, saveCompanyBranding } from './modules/branding/tenantBranding.js';

const CONFIDENTIAL_DOC_CATEGORIES = new Set([
  'PAN Card', 'Aadhaar / National ID', 'Passport', 'Bank Proof',
  'Salary Revision Letter', 'Offer Letter', 'Appointment Letter',
]);

function localDateYmd(dt, tz) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz || DEFAULT_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(dt);
  } catch {
    return dt.toISOString().slice(0, 10);
  }
}

function localTimeHHMM(iso, tz) {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat('en-IN', { timeZone: tz || DEFAULT_TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(iso));
  } catch {
    return String(iso).slice(11, 16);
  }
}

function localMinutesOfDay(iso, tz) {
  if (!iso) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz || DEFAULT_TIME_ZONE, hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso));
    const h = Number(parts.find(p => p.type === 'hour')?.value || 0);
    const m = Number(parts.find(p => p.type === 'minute')?.value || 0);
    return h * 60 + m;
  } catch {
    return null;
  }
}

function parseShiftHHMM(str) {
  if (!str || !/^\d{2}:\d{2}/.test(str)) return 9 * 60;
  const [h, m] = str.split(':').map(Number);
  return h * 60 + m;
}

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

export function formatEmployeeCode(prefix, num, padding = 4) {
  const cleanPrefix = String(prefix ?? 'EMP-');
  const padWidth = Math.max(1, Math.min(8, Number(padding) || 4));
  const seq = Math.max(1, Math.floor(Number(num) || 1));
  return `${cleanPrefix}${String(seq).padStart(padWidth, '0')}`;
}

export function resolveEmployeeName({ firstName, lastName, displayName }) {
  const fn = String(firstName || '').trim();
  const ln = String(lastName || '').trim();
  const dn = String(displayName || '').trim();
  if (fn || ln) {
    const composed = [fn, ln].filter(Boolean).join(' ').slice(0, 150);
    return { firstName: fn || null, lastName: ln || null, displayName: dn || composed };
  }
  if (!dn) throw fail('First name or full name is required.', 400);
  const parts = dn.split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0]?.slice(0, 80) || null,
    lastName: parts.length > 1 ? parts.slice(1).join(' ').slice(0, 80) : null,
    displayName: dn,
  };
}

export function parseDobAndBirthday({ dateOfBirth, birthday }) {
  const dob = dateOfBirth ? String(dateOfBirth).trim() : '';
  if (dob) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) throw fail('Date of birth must be YYYY-MM-DD.', 400);
    const dt = new Date(`${dob}T00:00:00.000Z`);
    if (!Number.isFinite(dt.getTime()) || dt.toISOString().slice(0, 10) !== dob) throw fail('Invalid date of birth.', 400);
    const yr = dt.getUTCFullYear();
    const nowDay = today();
    if (yr < 1920 || dob > nowDay) throw fail('Date of birth must be between 1920 and today.', 400);
    return { dateOfBirth: dob, birthdayMmdd: dob.slice(5, 10) };
  }
  const bday = birthday ? String(birthday).trim() : '';
  return { dateOfBirth: null, birthdayMmdd: bday || null };
}

export async function nextAvailableEmployeeCode(q, companyId) {
  const compRows = await q('SELECT emp_code_prefix,emp_code_next,emp_code_padding FROM companies WHERE id=?', [companyId]);
  const prefix = compRows[0]?.emp_code_prefix ?? 'EMP-';
  let nextNumber = Math.max(1, Number(compRows[0]?.emp_code_next) || 1001);
  const padding = Math.max(1, Math.min(8, Number(compRows[0]?.emp_code_padding) || 4));
  const existing = await q('SELECT LOWER(employee_number) AS num FROM employees WHERE company_id=?', [companyId]);
  const used = new Set(existing.map(r => r.num));
  let guard = 0;
  let candidate = formatEmployeeCode(prefix, nextNumber, padding);
  while (used.has(candidate.toLowerCase()) && guard < 10000) {
    nextNumber++;
    candidate = formatEmployeeCode(prefix, nextNumber, padding);
    guard++;
  }
  return { prefix, nextNumber, padding, previewCode: candidate, existingCount: existing.length };
}

export async function advanceEmployeeCodeSeriesIfNeeded(q, companyId, assignedCode) {
  const compRows = await q('SELECT emp_code_prefix,emp_code_next FROM companies WHERE id=?', [companyId]);
  if (!compRows.length) return;
  const prefix = String(compRows[0].emp_code_prefix ?? 'EMP-');
  const currentNext = Math.max(1, Number(compRows[0].emp_code_next) || 1001);
  const code = String(assignedCode || '').trim();
  if (code.toLowerCase().startsWith(prefix.toLowerCase())) {
    const tail = code.slice(prefix.length);
    if (/^\d+$/.test(tail)) {
      const parsed = Number(tail);
      if (Number.isSafeInteger(parsed) && parsed >= currentNext) {
        await q('UPDATE companies SET emp_code_next=? WHERE id=?', [parsed + 1, companyId]);
      }
    }
  }
}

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

export function registerOrganization(app,{db,auth,can,canAtSite,canAtSiteRead=canAtSite,wrap,audit}){
  const optStr=(max)=>z.union([z.string().trim().max(max),z.null()]).optional().transform(v=>v?v:null);
  const optEmail=z.union([z.string().trim().email().max(190),z.literal(''),z.null()]).optional().transform(v=>v?v:null);
  const optInt=(min,max)=>z.union([z.coerce.number().int().min(min).max(max),z.literal(''),z.null()]).optional().transform(v=>v===''||v===undefined||v===null?null:Number(v));

  // Companies the user is authorized for (role assignment or home company).
  app.get('/api/org/companies',auth,wrap(async(req,res)=>{
    const companies=[];
    for(const companyId of new Set(req.user.companies)){
      const identity={...req.user,company_id:companyId};
      const rows=await db.scopedTransaction(identity,q=>q('SELECT id,name,legal_code,registration_number,tax_id,country,currency,fy_start_month,address,contact_email,contact_phone,created_at FROM companies WHERE id=?',[companyId]));
      if(db.trustedTenantRouting&&(!Array.isArray(rows)||rows.length!==1||typeof rows[0]?.id!=='string'||rows[0].id.toLowerCase()!==companyId.toLowerCase()))
        throw fail('Company configuration is incomplete. Contact your administrator.',503);
      if(rows[0])companies.push(rows[0]);
    }
    companies.sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));res.json(companies);
  }));
  // A new legal entity. The creator receives the same roles there that they hold in the current company.
  app.post('/api/org/companies',auth,can('org.write'),wrap(async(req,res)=>{
    if(db.trustedTenantRouting&&!db.singleIdentityRouting)throw fail('Company creation requires trusted tenant membership and database principal provisioning.',409);
    const d=z.object({
      name:text(1,160),
      legalCode:optStr(32).transform(v=>v?v.toUpperCase():null),
      registrationNumber:optStr(80),
      taxId:optStr(80),
      country:optStr(80),
      currency:optStr(12).transform(v=>v?v.toUpperCase():null),
      fyStartMonth:optInt(1,12),
      address:optStr(400),
      contactEmail:optEmail,
      contactPhone:optStr(40),
      siteCode:text(1,32).transform(v=>v.toUpperCase()).default('MAIN'),
      siteName:text(1,150).default('Main site'),
      siteType:optStr(40),
      timeZone:zone.default(DEFAULT_TIME_ZONE)
    }).parse(req.body),id=randomUUID(),now=new Date().toISOString();
    const companyTransaction=db.singleIdentityRouting?fn=>db.scopedTransaction(req.user,fn):db.transaction;
    await companyTransaction(async q=>{
      if(db.singleIdentityRouting){
        if(!req.sessionTokenHash||!req.user.tenant_id)throw fail('An authenticated organization session is required.',401);
        const sessions=await q("SELECT s.user_id FROM sessions s WITH (UPDLOCK,HOLDLOCK) JOIN users u ON u.id=s.user_id AND u.company_id=s.company_id WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>? AND COALESCE(u.status,'Active')='Active'",[req.sessionTokenHash,req.user.id,now]);
        if(sessions.length!==1)throw fail('The authenticated session is no longer active.',401);
        const roles=await q("SELECT role FROM role_assignments WITH (UPDLOCK,HOLDLOCK) WHERE user_id=? AND company_id=? AND site_id IS NULL AND role='hr_admin'",[req.user.id,req.user.company_id]);
        if(roles.length!==1)throw fail('Organization permission is no longer active.',403);
      }
      const same=await q(`SELECT id FROM companies WHERE LOWER(name)=LOWER(?) AND id IN (${req.user.companies.map(()=>'?').join(',')})`,[d.name,...req.user.companies]);if(same.length)throw fail('A company with this name already exists.',409);
      await q('INSERT INTO companies(id,name,legal_code,registration_number,tax_id,country,currency,fy_start_month,address,contact_email,contact_phone,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',[id,d.name,d.legalCode,d.registrationNumber,d.taxId,d.country,d.currency||'INR',d.fyStartMonth||4,d.address,d.contactEmail,d.contactPhone,now]);
      if(db.singleIdentityRouting)await q('EXEC dbo.inattend_single_identity_enroll_company ?,?,?,?',[req.user.tenant_id,req.user.company_id,id,req.user.id]);
      const siteId=randomUUID();
      await q('INSERT INTO sites(id,company_id,code,name,site_type,time_zone,country,status,created_at) VALUES(?,?,?,?,?,?,?,?,?)',[siteId,id,d.siteCode,d.siteName,d.siteType||'Head Office',d.timeZone,d.country||null,'Active',now]);
      await q('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),id,siteId,'0001-01-01',d.timeZone,now,req.user.id]);
      const roles=await q('SELECT role FROM role_assignments WHERE user_id=? AND company_id=? AND role<>? AND site_id IS NULL',[req.user.id,req.user.company_id,'manager']);
      for(const r of roles)await q('INSERT INTO role_assignments(id,user_id,company_id,role,created_at,created_by) VALUES(?,?,?,?,?,?)',[randomUUID(),req.user.id,id,r.role,now,req.user.id]);
      await audit(q,req.user,'company.created',id);
    });
    let inventoryWarning;
    if(db.singleIdentityRouting){try{await db.refreshCompanyInventory({force:true})}catch{inventoryWarning='Company created; the company list will refresh when database access is restored.'}}
    res.status(201).json({id,...(inventoryWarning?{warning:inventoryWarning}:{})});
  }));
  app.patch('/api/org/companies/:id',auth,can('org.write'),wrap(async(req,res)=>{
    if(req.params.id!==req.user.company_id)throw fail('Switch to this company before updating its profile.',403);
    const d=z.object({
      name:text(1,160).optional(),
      legalCode:optStr(32).transform(v=>v?v.toUpperCase():null),
      registrationNumber:optStr(80),
      taxId:optStr(80),
      country:optStr(80),
      currency:optStr(12).transform(v=>v?v.toUpperCase():null),
      fyStartMonth:optInt(1,12),
      address:optStr(400),
      contactEmail:optEmail,
      contactPhone:optStr(40)
    }).parse(req.body);
    if(d.name!==undefined){
      for(const companyId of req.user.companies){
        if(companyId===req.user.company_id)continue;
        const identity={...req.user,company_id:companyId};
        const matches=await db.scopedTransaction(identity,q=>q('SELECT id FROM companies WHERE id=? AND LOWER(name)=LOWER(?)',[companyId,d.name]));
        if(matches.length)throw fail('A company with this name already exists.',409);
      }
    }
    await requestScopedDb(db,req.user).transaction(async q=>{
      const cur=(await q('SELECT * FROM companies WHERE id=?',[req.user.company_id]))[0];
      if(!cur)throw fail('Company not found.',404);
      const nextName=d.name??cur.name;
      const same=await q(`SELECT id FROM companies WHERE LOWER(name)=LOWER(?) AND id<>? AND id IN (${req.user.companies.map(()=>'?').join(',')})`,[nextName,req.user.company_id,...req.user.companies]);
      if(same.length)throw fail('A company with this name already exists.',409);
      await q('UPDATE companies SET name=?,legal_code=?,registration_number=?,tax_id=?,country=?,currency=?,fy_start_month=?,address=?,contact_email=?,contact_phone=? WHERE id=?',[
        nextName,
        d.legalCode!==undefined?d.legalCode:cur.legal_code,
        d.registrationNumber!==undefined?d.registrationNumber:cur.registration_number,
        d.taxId!==undefined?d.taxId:cur.tax_id,
        d.country!==undefined?d.country:cur.country,
        d.currency!==undefined?d.currency:cur.currency,
        d.fyStartMonth!==undefined?d.fyStartMonth:cur.fy_start_month,
        d.address!==undefined?d.address:cur.address,
        d.contactEmail!==undefined?d.contactEmail:cur.contact_email,
        d.contactPhone!==undefined?d.contactPhone:cur.contact_phone,
        req.user.company_id
      ]);
      await audit(q,req.user,'company.updated',req.user.company_id);
    });
    res.status(204).end();
  }));

  const optCoord=(min,max)=>z.union([z.coerce.number().min(min).max(max),z.literal(''),z.null()]).optional().transform(v=>v===''||v===undefined||v===null?null:Number(v));

  app.get('/api/org/sites',auth,canAtSiteRead('org.read'),wrap(async(req,res)=>{const filter=req.siteScope?` AND s.id IN (${req.siteScope.map(()=>'?').join(',')})`:'';res.json(await requestScopedDb(db,req.user).query(`SELECT s.id,s.code,s.name,s.site_type,s.time_zone,s.address,s.city,s.state,s.country,s.postal_code,s.contact_phone,s.geofence_radius_m,s.latitude,s.longitude,s.require_geofence,s.require_selfie,s.status,(SELECT COUNT(*) FROM employee_assignments a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.company_id=s.company_id AND a.site_id=s.id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) AND e.status=?) AS headcount FROM sites s WHERE s.company_id=?${filter} ORDER BY s.code`,[today(),today(),'Active',req.user.company_id,...(req.siteScope||[])]))}));
  app.post('/api/org/sites',auth,can('org.write'),wrap(async(req,res)=>{
    const d=z.object({
      code:text(1,32).transform(v=>v.toUpperCase()),
      name:text(1,150),
      timeZone:zone,
      siteType:optStr(40),
      address:optStr(400),
      city:optStr(100),
      state:optStr(100),
      country:optStr(80),
      postalCode:optStr(24),
      contactPhone:optStr(40),
      geofenceRadiusM:optInt(25,50000),
      latitude:optCoord(-90,90),
      longitude:optCoord(-180,180),
      requireGeofence:z.boolean().optional(),
      requireSelfie:z.boolean().optional()
    }).parse(req.body),id=randomUUID();
    await db.scopedTransaction(req.user,async q=>{const now=new Date().toISOString();await q('INSERT INTO sites(id,company_id,code,name,site_type,time_zone,address,city,state,country,postal_code,contact_phone,geofence_radius_m,latitude,longitude,require_geofence,require_selfie,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',[id,req.user.company_id,d.code,d.name,d.siteType||'Branch Office',d.timeZone,d.address,d.city,d.state,d.country,d.postalCode,d.contactPhone,d.geofenceRadiusM,d.latitude??null,d.longitude??null,d.requireGeofence?1:0,d.requireSelfie?1:0,'Active',now]);await q('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),req.user.company_id,id,'0001-01-01',d.timeZone,now,req.user.id]);await audit(q,req.user,'site.created',id)});
    res.status(201).json({id});
  }));
  app.patch('/api/org/sites/:id',auth,can('org.write'),wrap(async(req,res)=>{
    const d=z.object({
      name:text(1,150).optional(),
      timeZone:zone.optional(),
      siteType:optStr(40),
      address:optStr(400),
      city:optStr(100),
      state:optStr(100),
      country:optStr(80),
      postalCode:optStr(24),
      contactPhone:optStr(40),
      geofenceRadiusM:optInt(25,50000),
      latitude:optCoord(-90,90),
      longitude:optCoord(-180,180),
      requireGeofence:z.boolean().optional(),
      requireSelfie:z.boolean().optional(),
      status:z.enum(['Active','Inactive']).optional()
    }).parse(req.body);
    await db.scopedTransaction(req.user,async q=>{
      await q('UPDATE companies SET name=name WHERE id=?',[req.user.company_id]);const rows=await q('SELECT * FROM sites WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);if(!rows.length)throw fail('Site not found.',404);
      if(d.status==='Inactive'){const used=await q('SELECT a.id FROM employee_assignments a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.company_id=? AND a.site_id=? AND e.status=? AND (a.effective_to IS NULL OR a.effective_to>=?) LIMIT 1',[req.user.company_id,req.params.id,'Active',today()]);if(used.length)throw fail('Transfer active employees before deactivating this site.',409);const others=await q('SELECT id FROM sites WHERE company_id=? AND status=? AND id<>?',[req.user.company_id,'Active',req.params.id]);if(!others.length)throw fail('At least one active site is required.',409)}
      const r=rows[0];if(d.timeZone&&d.timeZone!==r.time_zone){const history=await q('SELECT id FROM site_time_zones WHERE site_id=? AND company_id=?',[r.id,req.user.company_id]);const now=new Date().toISOString(),effective=new Intl.DateTimeFormat('en-CA',{timeZone:r.time_zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());if(!history.length)await q('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),req.user.company_id,r.id,'0001-01-01',r.time_zone,now,'baseline:assumed']);const same=await q('SELECT id FROM site_time_zones WHERE site_id=? AND effective_from=?',[r.id,effective]);if(same.length)throw fail('A time-zone change is already recorded for this site today.',409);await q('INSERT INTO site_time_zones(id,company_id,site_id,effective_from,time_zone,recorded_at,recorded_by) VALUES(?,?,?,?,?,?,?)',[randomUUID(),req.user.company_id,r.id,effective,d.timeZone,now,req.user.id])}
      await q('UPDATE sites SET name=?,site_type=?,time_zone=?,address=?,city=?,state=?,country=?,postal_code=?,contact_phone=?,geofence_radius_m=?,latitude=?,longitude=?,require_geofence=?,require_selfie=?,status=? WHERE id=? AND company_id=?',[
        d.name??r.name,
        d.siteType!==undefined?d.siteType:r.site_type,
        d.timeZone??r.time_zone,
        d.address!==undefined?d.address:r.address,
        d.city!==undefined?d.city:r.city,
        d.state!==undefined?d.state:r.state,
        d.country!==undefined?d.country:r.country,
        d.postalCode!==undefined?d.postalCode:r.postal_code,
        d.contactPhone!==undefined?d.contactPhone:r.contact_phone,
        d.geofenceRadiusM!==undefined?d.geofenceRadiusM:r.geofence_radius_m,
        d.latitude!==undefined?d.latitude:r.latitude,
        d.longitude!==undefined?d.longitude:r.longitude,
        d.requireGeofence!==undefined?(d.requireGeofence?1:0):(r.require_geofence||0),
        d.requireSelfie!==undefined?(d.requireSelfie?1:0):(r.require_selfie||0),
        d.status??r.status,
        req.params.id,req.user.company_id
      ]);
      await audit(q,req.user,'site.updated',req.params.id);
    });
    res.status(204).end();
  }));
  app.delete('/api/org/sites/:id',auth,can('org.write'),wrap(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    await db.scopedTransaction(req.user,async q=>{
      const c=req.user.company_id;
      await q('UPDATE companies SET name=name WHERE id=?',[c]);
      const rows=await q('SELECT id,name FROM sites WHERE id=? AND company_id=?',[id,c]);
      if(!rows.length)throw fail('Site not found.',404);
      const others=await q('SELECT id FROM sites WHERE company_id=? AND id<>?',[c,id]);
      if(!others.length)throw fail('Cannot delete the only site in this company.',409);
      const checks=[
        ['SELECT id FROM employee_assignments WHERE company_id=? AND site_id=? LIMIT 1','employees or assignment history'],
        ['SELECT id FROM devices WHERE company_id=? AND site_id=? LIMIT 1','attendance devices'],
        ['SELECT id FROM device_site_bindings WHERE company_id=? AND site_id=? LIMIT 1','device site bindings'],
        ['SELECT id FROM shift_masters WHERE company_id=? AND site_id=? LIMIT 1','shift masters'],
        ['SELECT id FROM role_assignments WHERE company_id=? AND site_id=? LIMIT 1','site role assignments'],
        ['SELECT id FROM payroll_site_signoffs WHERE company_id=? AND site_id=? LIMIT 1','payroll site signoffs']
      ];
      for(const [sql,label] of checks){
        const used=await q(sql,[c,id]);
        if(used.length)throw fail(`Cannot delete this site because it is linked to ${label}. Deactivate it instead.`,409);
      }
      if(db.provider==='mssql'){
        await q('EXEC dbo.inattend_scoped_delete_site_time_zones ?, ?',[id,c]);
        await q('EXEC dbo.inattend_scoped_delete_site ?, ?',[id,c]);
      }else{
        await q('DELETE FROM site_time_zones WHERE company_id=? AND site_id=?',[c,id]);
        await q('DELETE FROM sites WHERE id=? AND company_id=?',[id,c]);
      }
      await audit(q,req.user,'site.deleted',id);
    });
    res.status(204).end();
  }));

  app.get('/api/org/masters',auth,can('org.read'),wrap(async(req,res)=>{
    const kind=req.query.kind?z.enum(MASTER_KINDS).parse(req.query.kind):null;
    const t=today();
    const sql=`SELECT m.id,m.kind,m.code,m.name,m.parent_id,m.status,
      CASE m.kind
        WHEN 'department' THEN (SELECT COUNT(*) FROM employee_assignments a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.company_id=m.company_id AND a.department_id=m.id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) AND e.status='Active')
        WHEN 'designation' THEN (SELECT COUNT(*) FROM employee_assignments a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.company_id=m.company_id AND a.designation_id=m.id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) AND e.status='Active')
        WHEN 'cost_centre' THEN (SELECT COUNT(*) FROM employee_assignments a JOIN employees e ON e.id=a.employee_id AND e.company_id=a.company_id WHERE a.company_id=m.company_id AND a.cost_centre_id=m.id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) AND e.status='Active')
        WHEN 'employment_type' THEN (SELECT COUNT(*) FROM employments em JOIN employees e ON e.id=em.employee_id AND e.company_id=em.company_id WHERE em.company_id=m.company_id AND em.employment_type_id=m.id AND em.start_date<=? AND (em.end_date IS NULL OR em.end_date>=?) AND e.status='Active')
        ELSE 0
      END AS headcount
      FROM org_masters m WHERE m.company_id=?${kind?' AND m.kind=?':''} ORDER BY m.kind,m.name`;
    res.json(await requestScopedDb(db,req.user).query(sql,kind?[t,t,t,t,t,t,t,t,req.user.company_id,kind]:[t,t,t,t,t,t,t,t,req.user.company_id]));
  }));
  app.post('/api/org/masters',auth,can('org.write'),wrap(async(req,res)=>{
    const d=z.object({kind:z.enum(MASTER_KINDS),code:text(1,32).transform(v=>v.toUpperCase()),name:text(1,150),parentId:optId}).parse(req.body),id=randomUUID();
    await requestScopedDb(db,req.user).transaction(async q=>{
      if(d.parentId&&!(await q('SELECT id FROM org_masters WHERE id=? AND company_id=? AND kind=?',[d.parentId,req.user.company_id,d.kind])).length)throw fail('Parent not found.',404);
      await q('INSERT INTO org_masters(id,company_id,kind,code,name,parent_id,status,created_at) VALUES(?,?,?,?,?,?,?,?)',[id,req.user.company_id,d.kind,d.code,d.name,d.parentId||null,'Active',new Date().toISOString()]);await audit(q,req.user,`org.${d.kind}.created`,id);
    });
    res.status(201).json({id});
  }));
  app.patch('/api/org/masters/:id',auth,can('org.write'),wrap(async(req,res)=>{
    const d=z.object({code:text(1,32).transform(v=>v.toUpperCase()).optional(),name:text(1,150).optional(),parentId:z.union([z.string().uuid(),z.null(),z.literal('')]).optional(),status:z.enum(['Active','Inactive']).optional()}).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q=>{
      const rows=await q('SELECT id,kind,code,name,parent_id,status FROM org_masters WHERE id=? AND company_id=?',[req.params.id,req.user.company_id]);
      if(!rows.length)throw fail('Not found.',404);
      const cur=rows[0];
      let nextParent=cur.parent_id;
      if(d.parentId!==undefined){
        nextParent=d.parentId||null;
        if(nextParent===cur.id)throw fail('An item cannot be its own parent.',400);
        if(nextParent&&!(await q('SELECT id FROM org_masters WHERE id=? AND company_id=? AND kind=?',[nextParent,req.user.company_id,cur.kind])).length)throw fail('Parent not found.',404);
      }
      await q('UPDATE org_masters SET code=?,name=?,parent_id=?,status=? WHERE id=? AND company_id=?',[d.code??cur.code,d.name??cur.name,nextParent,d.status??cur.status,req.params.id,req.user.company_id]);
      await audit(q,req.user,'org.master.updated',req.params.id);
    });
    res.status(204).end();
  }));
  app.delete('/api/org/masters/:id',auth,can('org.write'),wrap(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    await requestScopedDb(db,req.user).transaction(async q=>{
      const c=req.user.company_id;
      const rows=await q('SELECT id,kind,name FROM org_masters WHERE id=? AND company_id=?',[id,c]);
      if(!rows.length)throw fail('Organization item not found.',404);
      const cur=rows[0];
      const children=await q('SELECT id FROM org_masters WHERE company_id=? AND parent_id=? LIMIT 1',[c,id]);
      if(children.length)throw fail(`Cannot delete "${cur.name}" because sub-items reference it as their parent.`,409);
      const refSql=cur.kind==='department'?'SELECT id FROM employee_assignments WHERE company_id=? AND department_id=? LIMIT 1'
        :cur.kind==='designation'?'SELECT id FROM employee_assignments WHERE company_id=? AND designation_id=? LIMIT 1'
        :cur.kind==='cost_centre'?'SELECT id FROM employee_assignments WHERE company_id=? AND cost_centre_id=? LIMIT 1'
        :cur.kind==='employment_type'?'SELECT id FROM employments WHERE company_id=? AND employment_type_id=? LIMIT 1'
        :null;
      if(refSql){
        const used=await q(refSql,[c,id]);
        if(used.length)throw fail(`Cannot delete "${cur.name}" because employees are linked to it. Deactivate it instead.`,409);
      }
      if(db.provider==='mssql')await q('EXEC dbo.inattend_scoped_delete_org_master ?, ?',[id,c]);
      else await q('DELETE FROM org_masters WHERE id=? AND company_id=?',[id,c]);
      await audit(q,req.user,'org.master.deleted',id);
    });
    res.status(204).end();
  }));

  // Employee code auto-generation series configuration (HR can inspect preview or initiate a new series).
  app.get('/api/org/employee-code-series',auth,can('people.read'),wrap(async(req,res)=>{
    const series=await nextAvailableEmployeeCode(requestScopedDb(db,req.user).query,req.user.company_id);
    res.json(series);
  }));
  app.put('/api/org/employee-code-series',auth,can('people.write'),wrap(async(req,res)=>{
    const d=z.object({
      prefix:z.string().trim().max(24).regex(/^[A-Za-z0-9/_-]*$/,'Prefix can contain letters, numbers, hyphens, underscores, or slashes.'),
      nextNumber:z.coerce.number().int().min(1).max(9999999),
      padding:z.coerce.number().int().min(1).max(8).default(4),
      reason:optStr(240)
    }).parse(req.body);
    let series;
    await requestScopedDb(db,req.user).transaction(async q=>{
      await q('UPDATE companies SET emp_code_prefix=?,emp_code_next=?,emp_code_padding=? WHERE id=?',[d.prefix,d.nextNumber,d.padding,req.user.company_id]);
      await audit(q,req.user,'org.employee_code_series_updated',req.user.company_id);
      series=await nextAvailableEmployeeCode(q,req.user.company_id);
    });
    res.json(series);
  }));

  // Employee profile with full employment and assignment history.
  app.get('/api/employees/:id',auth,wrap(async(req,res)=>{
    const c=req.user.company_id,id=z.string().uuid().parse(req.params.id);
    const hasPeopleRead=req.user.permissions.includes('people.read');
    if(!hasPeopleRead && !(await isEmployeeInManagerSubtree(requestScopedDb(db,req.user).query,req.user,id))){
      throw fail('Not permitted.',403);
    }
    const e=await requestScopedDb(db,req.user).query('SELECT id,employee_number,first_name,last_name,display_name,email,phone,whatsapp_number,work_mode_default,access_mode,default_shift_master_id,biometric_code,status,created_at,date_of_birth,birthday_mmdd,COALESCE(row_version,1) AS row_version FROM employees WHERE id=? AND company_id=?',[id,c]);if(!e.length)throw fail('Employee not found.',404);
    const empRow=e[0];
    empRow.row_version=Number(empRow.row_version||1);
    if(!hasPeopleRead||req.query.scope==='manager'||req.query.workspace==='manager'){
      empRow.date_of_birth=null;
      delete empRow.biometric_code;
    }
    if(!empRow.first_name&&empRow.display_name){
      const parts=empRow.display_name.trim().split(/\s+/);
      empRow.first_name=parts[0]||null;
      empRow.last_name=parts.length>1?parts.slice(1).join(' '):null;
    }
    const [employments,assignments,account,manager,reports,extras]=await Promise.all([
      requestScopedDb(db,req.user).query('SELECT em.id,em.start_date,em.end_date,em.end_reason,t.name AS employment_type FROM employments em LEFT JOIN org_masters t ON t.id=em.employment_type_id WHERE em.employee_id=? AND em.company_id=? ORDER BY em.start_date DESC',[id,c]),
      requestScopedDb(db,req.user).query('SELECT a.id,a.employment_id,a.effective_from,a.effective_to,a.site_id,a.department_id,a.designation_id,a.cost_centre_id,s.name AS site_name,dp.name AS department_name,dg.name AS designation_name,cc.name AS cost_centre_name FROM employee_assignments a JOIN sites s ON s.id=a.site_id LEFT JOIN org_masters dp ON dp.id=a.department_id LEFT JOIN org_masters dg ON dg.id=a.designation_id LEFT JOIN org_masters cc ON cc.id=a.cost_centre_id WHERE a.employee_id=? AND a.company_id=? ORDER BY a.effective_from DESC',[id,c]),
      requestScopedDb(db,req.user).query('SELECT u.username FROM employee_accounts x JOIN users u ON u.id=x.user_id WHERE x.employee_id=? AND x.company_id=?',[id,c]),
      requestScopedDb(db,req.user).query('SELECT m.id,m.display_name FROM reporting_lines r JOIN employees m ON m.id=r.manager_employee_id WHERE r.employee_id=? AND r.company_id=?',[id,c]),
      requestScopedDb(db,req.user).query('SELECT COUNT(*) AS count FROM reporting_lines r JOIN employees x ON x.id=r.employee_id WHERE r.manager_employee_id=? AND r.company_id=? AND x.status=?',[id,c,'Active']),
      buildEmployeeExtras(requestScopedDb(db,req.user).query,req.user,id,req.query)
    ]);
    res.json({employee:empRow,employments,assignments,account:account[0]?.username||null,manager:manager[0]||null,directReports:Number(reports[0]?.count||0),...extras});
  }));
  // Rich Employee 360° tabbed data: attendance, shifts, leave balances/requests, device mappings, direct reports, account/sessions, and compensation/payslips.
  app.get('/api/employees/:id/profile-360',auth,wrap(async(req,res)=>{
    const c=req.user.company_id,id=z.string().uuid().parse(req.params.id),t=today();
    const hasPeopleRead=req.user.permissions.includes('people.read');
    if(!hasPeopleRead && !(await isEmployeeInManagerSubtree(requestScopedDb(db,req.user).query,req.user,id))){
      throw fail('Not permitted.',403);
    }
    const managerScoped=req.query.scope==='manager'||req.query.workspace==='manager'||!hasPeopleRead;
    const empRows=await requestScopedDb(db,req.user).query('SELECT id,email,phone,work_mode_default,access_mode,biometric_code,date_of_birth,birthday_mmdd,default_shift_master_id,status,primary_device_id,device_bound_at,device_reset_count,device_last_reset_at,external_source,row_version FROM employees WHERE id=? AND company_id=?',[id,c]);
    if(!empRows.length)throw fail('Employee not found.',404);
    const empMeta=empRows[0];

    const siteRows=await requestScopedDb(db,req.user).query(
      `SELECT s.id,s.name,s.geofence_radius_m,s.require_geofence,s.require_selfie,
        COALESCE((SELECT z.time_zone FROM site_time_zones z WHERE z.site_id=s.id AND z.company_id=s.company_id AND z.effective_from<=? ORDER BY z.effective_from DESC LIMIT 1),s.time_zone) AS time_zone
       FROM employee_assignments a JOIN sites s ON s.id=a.site_id AND s.company_id=a.company_id
       WHERE a.company_id=? AND a.employee_id=? AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
       ORDER BY a.effective_from DESC LIMIT 1`,
      [t,c,id,t,t]
    );
    const currentSite=siteRows[0]||null;
    const empTz=currentSite?.time_zone||DEFAULT_TIME_ZONE;
    const todayLocal=localDateYmd(new Date(),empTz);
    const [ty,tm,td]=todayLocal.split('-').map(Number);
    const sinceDate=new Date(Date.UTC(ty,tm-1,td-29)).toISOString().slice(0,10);
    const fetchFromDate=new Date(Date.UTC(ty,tm-1,td-31)).toISOString().slice(0,10);
    const sinceIso=`${fetchFromDate}T00:00:00.000Z`;
    const nowIso=new Date().toISOString();
    const canSeeSalary=!managerScoped&&hasPeopleRead&&salaryModuleEnabled(req.features)&&(req.user.permissions.includes('payroll.read')||req.user.permissions.includes('people.write'));
    const canSeeAccess=!managerScoped&&(hasPeopleRead||req.user.permissions.includes('access.employees'));
    const canSeeConfidentialDocs=!managerScoped&&hasPeopleRead&&(req.user.roles.includes('hr_admin')||req.user.roles.includes('admin')||req.user.permissions.includes('people.write')||req.user.permissions.includes('payroll.read'));

    const [
      allWindowPunches,
      windowShifts,
      pendingRegs,
      pendingWorkModes,
      leaveTypes,
      ledgerSums,
      pendingLeaveSums,
      recentLeaveRequests,
      approvedLeavesWindow,
      calRows,
      holidaysWindow,
      regsWindow,
      defaultShiftRows,
      empDocs,
      deviceMappings,
      directReportsList,
      linkedAccount,
      salaryHistoryRows,
      publishedCompRevs,
      recentPayslips
    ]=await Promise.all([
      requestScopedDb(db,req.user).query('SELECT id,occurred_at,direction,source,work_mode FROM punches WHERE company_id=? AND employee_id=? AND occurred_at>=? ORDER BY occurred_at DESC',[c,id,sinceIso]),
      requestScopedDb(db,req.user).query("SELECT r.id,r.shift_date,r.shift_start,r.shift_end,r.grace_minutes,r.status,m.code AS shift_code,m.name AS shift_name,m.start_time,m.end_time FROM active_shift_rosters r LEFT JOIN shift_masters m ON m.id=r.shift_master_id WHERE r.company_id=? AND r.employee_id=? AND r.shift_date>=? AND r.shift_date<=? AND r.status='Published' ORDER BY r.shift_date DESC",[c,id,sinceDate,todayLocal]),
      requestScopedDb(db,req.user).query("SELECT COUNT(*) AS n FROM regularization_requests WHERE company_id=? AND employee_id=? AND status='Pending'",[c,id]),
      requestScopedDb(db,req.user).query("SELECT COUNT(*) AS n FROM work_mode_requests WHERE company_id=? AND employee_id=? AND status='Pending'",[c,id]),
      requestScopedDb(db,req.user).query("SELECT id,code,name,paid,tracks_balance,annual_entitlement FROM leave_types WHERE company_id=? AND status='Active' ORDER BY name",[c]),
      requestScopedDb(db,req.user).query('SELECT leave_type_id,COALESCE(SUM(days),0) AS balance FROM leave_ledger WHERE company_id=? AND employee_id=? GROUP BY leave_type_id',[c,id]),
      requestScopedDb(db,req.user).query("SELECT leave_type_id,COALESCE(SUM(leave_days),0) AS pending FROM leave_requests WHERE company_id=? AND employee_id=? AND status='Pending' GROUP BY leave_type_id",[c,id]),
      requestScopedDb(db,req.user).query('SELECT r.id,r.start_date,r.end_date,r.leave_days,r.status,r.reason,r.submitted_at,t.name AS leave_type FROM leave_requests r LEFT JOIN leave_types t ON t.id=r.leave_type_id WHERE r.company_id=? AND r.employee_id=? ORDER BY r.submitted_at DESC LIMIT 12',[c,id]),
      requestScopedDb(db,req.user).query("SELECT start_date,end_date,reason FROM leave_requests WHERE company_id=? AND employee_id=? AND status='Approved' AND start_date<=? AND end_date>=?",[c,id,todayLocal,sinceDate]),
      requestScopedDb(db,req.user).query('SELECT weekly_off_days FROM leave_calendars WHERE company_id=?',[c]),
      requestScopedDb(db,req.user).query('SELECT holiday_date,name FROM leave_holidays WHERE company_id=? AND holiday_date>=? AND holiday_date<=?',[c,sinceDate,todayLocal]),
      requestScopedDb(db,req.user).query("SELECT occurred_at,category,status FROM regularization_requests WHERE company_id=? AND employee_id=? AND occurred_at>=? AND status='Approved'",[c,id,sinceIso]),
      empMeta.default_shift_master_id?requestScopedDb(db,req.user).query('SELECT id,code,name,start_time,end_time,grace_minutes FROM shift_masters WHERE id=? AND company_id=?',[empMeta.default_shift_master_id,c]):Promise.resolve([]),
      requestScopedDb(db,req.user).query('SELECT category,status FROM employee_documents WHERE company_id=? AND employee_id=?',[c,id]),
      canSeeAccess?requestScopedDb(db,req.user).query('SELECT m.device_employee_code,d.name AS device_name,d.code AS device_code,d.vendor FROM device_employee_mappings m JOIN devices d ON d.id=m.device_id AND d.company_id=m.company_id WHERE m.company_id=? AND m.employee_id=? ORDER BY d.name',[c,id]):Promise.resolve([]),
      requestScopedDb(db,req.user).query("SELECT e.id,e.display_name,e.employee_number,e.email,dg.name AS designation_name FROM reporting_lines r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?) LEFT JOIN org_masters dg ON dg.id=a.designation_id WHERE r.company_id=? AND r.manager_employee_id=? AND e.status='Active' ORDER BY e.display_name",[t,t,c,id]),
      requestScopedDb(db,req.user).query('SELECT u.id AS user_id,u.username,u.role AS base_role FROM employee_accounts a JOIN users u ON u.id=a.user_id AND u.company_id=a.company_id WHERE a.company_id=? AND a.employee_id=?',[c,id]),
      canSeeSalary?requestScopedDb(db,req.user).query("SELECT id,template_id,effective_from,effective_to,status,annual_ctc,monthly_gross,currency,pay_basis,tax_regime,pf_enabled,pf_capped,pf_basis,esi_enabled,pt_enabled,monthly_tds_override,ot_multiplier,bank_name,bank_account_no,bank_ifsc,pan_number,uan_number,revision_reason,created_at FROM employee_salary_structures WHERE company_id=? AND employee_id=? AND status IN ('Active','Superseded') ORDER BY effective_from ASC, created_at ASC",[c,id]):Promise.resolve([]),
      canSeeSalary?requestScopedDb(db,req.user).query("SELECT new_structure_id,increment_pct,revision_reason,effective_from FROM compensation_revisions WHERE company_id=? AND employee_id=? AND status='Published'",[c,id]).catch(()=>[]):Promise.resolve([]),
      canSeeSalary?requestScopedDb(db,req.user).query('SELECT id,payroll_run_id,period,status,payable_days,calendar_days,lop_days,total_earnings,total_deductions,net_pay,currency,published_at FROM payslips WHERE company_id=? AND employee_id=? ORDER BY period DESC LIMIT 12',[c,id]):Promise.resolve([])
    ]);

    const recentPunches=allWindowPunches.slice(0,20);
    const recentShifts=windowShifts.slice(0,14);

    // Build 30-day attendance metrics & 14-day visual pulse
    const rawWo=String(calRows[0]?.weekly_off_days||'0,6').trim();
    const parsedWo=rawWo.startsWith('[')?JSON.parse(rawWo):rawWo.split(',').filter(Boolean).map(Number);
    const weeklyOffs=new Set(parsedWo.length?parsedWo:[0,6]);
    const employeeOffs=await employeeWeeklyOffByDate(requestScopedDb(db,req.user).query,c,id,sinceDate,todayLocal);
    const holidayMap=new Map(holidaysWindow.map(h=>[h.holiday_date,h.name]));
    const rosterByDate=new Map(windowShifts.map(r=>[r.shift_date,r]));
    const regDates=new Set(regsWindow.map(rg=>localDateYmd(new Date(rg.occurred_at),empTz)));
    const defShift=defaultShiftRows[0]||null;
    const ascPunches=[...allWindowPunches].reverse();

    let onTimeDays=0,lateDays=0,totalWorkedMin=0,workedDayCount=0;
    const dayRecords=[];
    for(let offset=29;offset>=0;offset--){
      const dt=new Date(Date.UTC(ty,tm-1,td-offset));
      const dateStr=dt.toISOString().slice(0,10);
      const dow=dt.getUTCDay();
      const win=siteDay(dateStr,empTz);
      const dayPunches=ascPunches.filter(p=>p.occurred_at>=win.from&&p.occurred_at<win.to);
      const roster=rosterByDate.get(dateStr);
      const shiftStart=roster?.start_time||defShift?.start_time||'09:00';
      const shiftEnd=roster?.end_time||defShift?.end_time||'18:00';
      const shiftName=roster?.shift_name||defShift?.name||'General';
      const grace=Number(roster?.grace_minutes??defShift?.grace_minutes??15);
      const scheduledMin=roster||defShift?parseShiftHHMM(shiftStart):null;
      const holidayName=holidayMap.get(dateStr);
      const leaveObj=approvedLeavesWindow.find(l=>dateStr>=l.start_date&&dateStr<=l.end_date);
      const isWO=(employeeOffs[dateStr]||[...weeklyOffs]).includes(dow);
      const isReg=regDates.has(dateStr);

      let status='absent';
      let firstIn=null,lastOut=null,workedHours=0,lateMinutes=0,workMode=null;
      if(dayPunches.length){
        const sum=summarizePunches(dayPunches);
        const ins=dayPunches.filter(p=>p.direction==='IN');
        const outs=dayPunches.filter(p=>p.direction==='OUT');
        firstIn=ins[0]?localTimeHHMM(ins[0].occurred_at,empTz):localTimeHHMM(dayPunches[0].occurred_at,empTz);
        lastOut=outs.length?localTimeHHMM(outs[outs.length-1].occurred_at,empTz):null;
        workMode=ins[0]?.work_mode||dayPunches[0]?.work_mode||null;
        workedHours=Number(((sum.workedMinutes||0)/60).toFixed(1));
        if(sum.workedMinutes>0){totalWorkedMin+=sum.workedMinutes;workedDayCount++;}
        const firstInMin=ins[0]?localMinutesOfDay(ins[0].occurred_at,empTz):null;
        if(firstInMin!==null&&scheduledMin!==null&&firstInMin>scheduledMin+grace){lateMinutes=firstInMin-scheduledMin;}
        if(workMode==='WFH'&&lateMinutes===0){
          status='wfh';
          if(scheduledMin!==null&&!isWO&&!holidayName)onTimeDays++;
        }else if(lateMinutes>0&&!isReg&&!isWO&&!holidayName){
          status='late';
          lateDays++;
        }else{
          status=workMode==='WFH'?'wfh':'present';
          if(scheduledMin!==null&&!isWO&&!holidayName)onTimeDays++;
        }
      }else if(isReg){
        status='present';
        if(scheduledMin!==null)onTimeDays++;
      }else if(holidayName){
        status='holiday';
      }else if(leaveObj){
        status='leave';
      }else if(isWO){
        status='weekoff';
      }else if(!roster&&!defShift){
        status='not_scheduled';
      }else if(dateStr===todayLocal){
        status='not_punched';
      }else{
        status='absent';
      }

      dayRecords.push({
        date:dateStr,
        dayShort:String(dt.getUTCDate()).padStart(2,'0'),
        weekday:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][dow],
        status,
        shiftName:roster||defShift?`${shiftName} (${shiftStart}–${shiftEnd})`:'No assigned shift',
        firstIn,
        lastOut,
        workedHours,
        lateMinutes,
        workMode
      });
    }

    const pulse14=dayRecords.slice(-14);
    const todayRec=dayRecords[dayRecords.length-1];
    const todayRoster=rosterByDate.get(todayLocal);
    const todayShiftObj=todayRoster
      ?{name:todayRoster.shift_name||'Assigned Shift',code:todayRoster.shift_code||null,start_time:todayRoster.start_time||'09:00',end_time:todayRoster.end_time||'18:00'}
      :defShift?{name:defShift.name,code:defShift.code,start_time:defShift.start_time,end_time:defShift.end_time}:null;
    const todayWin=siteDay(todayLocal,empTz);
    const todayPunches=ascPunches.filter(p=>p.occurred_at>=todayWin.from&&p.occurred_at<todayWin.to);
    const lastTodayPunch=todayPunches.length?todayPunches[todayPunches.length-1]:null;
    const firstTodayIn=todayPunches.find(p=>p.direction==='IN')||lastTodayPunch;

    let liveStatus;
    if(lastTodayPunch){
      const inTime=localTimeHHMM(firstTodayIn.occurred_at,empTz)||'';
      const lastTime=localTimeHHMM(lastTodayPunch.occurred_at,empTz)||'';
      const modeLabel=lastTodayPunch.work_mode||firstTodayIn.work_mode||empMeta.work_mode_default||'On-site';
      if(lastTodayPunch.direction==='IN'){
        liveStatus=modeLabel==='WFH'
          ?{state:'wfh',label:`WFH · Clocked in ${inTime}`,subLabel:todayShiftObj?`${todayShiftObj.name} (${todayShiftObj.start_time}–${todayShiftObj.end_time})`:'Remote active',workMode:modeLabel,todayShift:todayShiftObj,lastPunchAt:lastTodayPunch.occurred_at,lastPunchDir:lastTodayPunch.direction}
          :{state:'clocked_in',label:`Clocked in ${inTime} · ${modeLabel}`,subLabel:todayShiftObj?`${todayShiftObj.name} (${todayShiftObj.start_time}–${todayShiftObj.end_time})`:'Active on site',workMode:modeLabel,todayShift:todayShiftObj,lastPunchAt:lastTodayPunch.occurred_at,lastPunchDir:lastTodayPunch.direction};
      }else{
        liveStatus={state:'clocked_out',label:`Clocked out ${lastTime}`,subLabel:`In at ${inTime} · ${modeLabel}`,workMode:modeLabel,todayShift:todayShiftObj,lastPunchAt:lastTodayPunch.occurred_at,lastPunchDir:lastTodayPunch.direction};
      }
    }else if(todayRec?.status==='leave'){
      liveStatus={state:'on_leave',label:'On Leave',subLabel:'Approved leave today',workMode:empMeta.work_mode_default||null,todayShift:todayShiftObj,lastPunchAt:null,lastPunchDir:null};
    }else if(todayRec?.status==='holiday'||todayRec?.status==='weekoff'){
      liveStatus={state:'off_day',label:todayRec.status==='holiday'?'Holiday':'Week Off',subLabel:holidayMap.get(todayLocal)||'Scheduled off day',workMode:empMeta.work_mode_default||null,todayShift:todayShiftObj,lastPunchAt:null,lastPunchDir:null};
    }else{
      liveStatus={state:'not_punched',label:todayShiftObj?'Not Punched':'No shift assigned',subLabel:todayShiftObj?`${todayShiftObj.name} · Expected ${todayShiftObj.start_time}`:'No punch recorded today',workMode:empMeta.work_mode_default||null,todayShift:todayShiftObj,lastPunchAt:null,lastPunchDir:null};
    }

    const onTimeDenom=onTimeDays+lateDays;
    const onTimePct=onTimeDenom>0?Math.round((onTimeDays/onTimeDenom)*100):null;
    const avgDailyHours=workedDayCount>0?Number((totalWorkedMin/workedDayCount/60).toFixed(1)):null;

    const visibleDocs=canSeeConfidentialDocs?empDocs:empDocs.filter(d=>!CONFIDENTIAL_DOC_CATEGORIES.has(d.category));
    const documentsSummary={
      total:visibleDocs.length,
      verified:visibleDocs.filter(d=>d.status==='Verified').length,
      pending:visibleDocs.filter(d=>d.status==='Pending').length,
      rejected:visibleDocs.filter(d=>d.status==='Rejected').length,
    };

    const balMap=new Map(ledgerSums.map(r=>[r.leave_type_id,Number(r.balance||0)]));
    const penMap=new Map(pendingLeaveSums.map(r=>[r.leave_type_id,Number(r.pending||0)]));
    const balances=leaveTypes.map(lt=>{
      const balance=balMap.get(lt.id)||0;
      const pending=penMap.get(lt.id)||0;
      return {
        id:lt.id,code:lt.code,name:lt.name,paid:!!Number(lt.paid),
        tracksBalance:!!Number(lt.tracks_balance),
        annualEntitlement:lt.annual_entitlement!==null?Number(lt.annual_entitlement):null,
        balance,pending,available:Math.max(0,balance-pending)
      };
    });

    let accountInfo=null;
    if(linkedAccount.length&&canSeeAccess){
      const uid=linkedAccount[0].user_id;
      const [roles,sess]=await Promise.all([
        requestScopedDb(db,req.user).query('SELECT role,site_id FROM role_assignments WHERE user_id=? AND company_id=?',[uid,c]),
        requestScopedDb(db,req.user).query('SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND expires_at>?',[uid,nowIso])
      ]);
      accountInfo={
        userId:uid,
        username:linkedAccount[0].username,
        baseRole:linkedAccount[0].base_role,
        roles:roles.map(r=>r.role),
        activeSessions:Number(sess[0]?.n||0)
      };
    }

    const revByStruct=new Map(publishedCompRevs.filter(rv=>rv.new_structure_id).map(rv=>[rv.new_structure_id,rv]));
    const activeSalList=salaryHistoryRows.filter(s=>s.status==='Active');
    const sal=activeSalList.find(s=>s.effective_from<=t&&(!s.effective_to||s.effective_to>=t))||activeSalList[activeSalList.length-1]||salaryHistoryRows[salaryHistoryRows.length-1]||null;

    const salaryTimeline=salaryHistoryRows.map((row,idx)=>{
      const prevRow=idx>0?salaryHistoryRows[idx-1]:null;
      const revMeta=revByStruct.get(row.id);
      let incrementPct=revMeta?Number(revMeta.increment_pct||0):null;
      if(incrementPct===null&&prevRow&&Number(prevRow.annual_ctc)>0){
        incrementPct=Number((((Number(row.annual_ctc)-Number(prevRow.annual_ctc))/Number(prevRow.annual_ctc))*100).toFixed(1));
      }
      return {
        id:row.id,
        effectiveFrom:row.effective_from,
        annualCtc:Number(row.annual_ctc||0),
        monthlyGross:Number(row.monthly_gross||0),
        currency:row.currency||'INR',
        status:row.status,
        reason:revMeta?.revision_reason||row.revision_reason||(idx===0?'Joining CTC':'CTC Revision'),
        incrementPct,
      };
    });

    const readinessItems=[
      {key:'contact',label:'Contact & Phone',done:Boolean(empMeta.phone&&empMeta.email),target:'action:edit'},
      {key:'dob',label:'Birthdate',done:Boolean(empMeta.date_of_birth||empMeta.birthday_mmdd),target:'action:edit'},
      {key:'shift',label:'Shift Assigned',done:Boolean(empMeta.default_shift_master_id||windowShifts.length>0),target:'tab:attendance'},
      ...(canSeeAccess?[{key:'biometric',label:'Biometric ID',done:Boolean(empMeta.biometric_code||deviceMappings.length>0),target:'action:edit'}]:[]),
      {key:'documents',label:'Documents',done:documentsSummary.verified>0||documentsSummary.total>0,target:'tab:documents'},
      ...(canSeeAccess?[{key:'login',label:'ESS Login',done:linkedAccount.length>0,target:'action:provision'}]:[]),
      ...(canSeeSalary?[{key:'compensation',label:'CTC & Bank IFSC',done:Boolean(sal&&sal.bank_ifsc&&sal.bank_account_no),target:'tab:compensation'}]:[]),
    ];
    const completedCount=readinessItems.filter(i=>i.done).length;
    const readiness={
      scorePct:readinessItems.length?Math.round((completedCount/readinessItems.length)*100):100,
      completedCount,
      totalCount:readinessItems.length,
      items:readinessItems
    };

    const policySummary={
      shiftRule:todayShiftObj?`${todayShiftObj.name} (${todayShiftObj.start_time}–${todayShiftObj.end_time}, ${Number(defShift?.grace_minutes??todayRoster?.grace_minutes??15)}m grace)`:'General (09:00–18:00, 15m grace)',
      weeklyOffs:[...(employeeOffs[todayLocal]||weeklyOffs)].sort().map(dayNum=>['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][dayNum]),
      siteName:currentSite?.name||'Unassigned',
      geofenceRadiusM:currentSite?.geofence_radius_m?Number(currentSite.geofence_radius_m):null,
      requireGeofence:Boolean(Number(currentSite?.require_geofence||0)),
      requireSelfie:Boolean(Number(currentSite?.require_selfie||0)),
      workModeDefault:empMeta.work_mode_default||'Site',
      wfhEligible:empMeta.access_mode!=='biometric_whatsapp_only',
    };

    const seenRep=new Set();
    const uniqueReports=[];
    for(const r of directReportsList){if(!seenRep.has(r.id)){seenRep.add(r.id);uniqueReports.push(r)}}

    const extras=await buildEmployeeExtras(requestScopedDb(db,req.user).query,req.user,id,req.query);
    res.json({
      liveStatus,
      readiness,
      documentsSummary,
      policySummary,
      ...extras,
      attendance:{
        windowDays:30,
        punchesCount:allWindowPunches.length,
        shiftsCount:windowShifts.length,
        onTimePct,
        avgDailyHours,
        pendingRegularizations:Number(pendingRegs[0]?.n||0),
        pendingWorkModes:Number(pendingWorkModes[0]?.n||0),
        pulse14,
        recentPunches,
        recentShifts
      },
      leave:{
        balances,
        recentRequests:recentLeaveRequests
      },
      ...(canSeeAccess?{devices:deviceMappings}:{}),
      deviceBinding:canSeeAccess?{
        primaryDeviceId:empMeta.primary_device_id||null,
        deviceBoundAt:empMeta.device_bound_at||null,
        deviceResetCount:Number(empMeta.device_reset_count||0),
        deviceLastResetAt:empMeta.device_last_reset_at||null,
        rowVersion:Number(empMeta.row_version||1),
      }:null,
      directReportsList:uniqueReports,
      accountInfo,
      compensation:canSeeSalary?{
        structure:sal?{
          id:sal.id,templateId:sal.template_id||null,effectiveFrom:sal.effective_from,annualCtc:Number(sal.annual_ctc||0),monthlyGross:Number(sal.monthly_gross||0),
          currency:sal.currency||'INR',payBasis:sal.pay_basis||'monthly',taxRegime:sal.tax_regime||'new',
          pfEnabled:!!Number(sal.pf_enabled),pfCapped:!!Number(sal.pf_capped),pfBasis:sal.pf_basis||'inherit',
          esiEnabled:!!Number(sal.esi_enabled),ptEnabled:!!Number(sal.pt_enabled),
          monthlyTdsOverride:sal.monthly_tds_override!==null&&sal.monthly_tds_override!==undefined?Number(sal.monthly_tds_override):null,
          otMultiplier:Number(sal.ot_multiplier||1.5),
          bankName:sal.bank_name||null,
          bankAccountMasked:sal.bank_account_no?maskAccount(sal.bank_account_no):null,
          bankIfsc:sal.bank_ifsc||null,panNumber:sal.pan_number||null,uanNumber:sal.uan_number||null,
          revisionReason:sal.revision_reason||''
        }:null,
        timeline:salaryTimeline,
        payslips:recentPayslips.map(p=>({...p,payroll_run_id:p.payroll_run_id,payable_days:Number(p.payable_days||0),lop_days:Number(p.lop_days||0),total_earnings:Number(p.total_earnings||0),total_deductions:Number(p.total_deductions||0),net_pay:Number(p.net_pay||0)}))
      }:null
    });
  }));
  // List active managers eligible for inline reporting assignment.
  app.get('/api/org/managers-options',auth,can('people.read'),wrap(async(req,res)=>{
    const c=req.user.company_id;
    const rows=await requestScopedDb(db,req.user).query(
      `SELECT DISTINCT e.id,e.employee_number,e.display_name
       FROM employees e
       JOIN employee_accounts a ON a.employee_id=e.id AND a.company_id=e.company_id
       JOIN users u ON u.id=a.user_id AND u.company_id=a.company_id
       LEFT JOIN role_assignments g ON g.user_id=u.id AND g.company_id=a.company_id AND g.role='manager'
       WHERE e.company_id=? AND e.status='Active' AND (u.role='manager' OR g.role='manager')
       ORDER BY e.display_name`,
      [c]
    );
    res.json(rows);
  }));
  // Update basic employee profile metadata with optimistic locking (row_version).
  app.patch('/api/employees/:id',auth,can('people.write'),wrap(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    const d=z.object({
      rowVersion:z.coerce.number().int().min(1).optional(),
      employeeNumber:text(1,64).optional(),
      firstName:z.union([z.string().trim().max(80),z.null()]).optional(),
      lastName:z.union([z.string().trim().max(80),z.null()]).optional(),
      displayName:text(1,150).optional(),
      email:z.string().trim().email().max(190).optional(),
      phone:optStr(40),
      whatsappNumber:optStr(40),
      workModeDefault:z.union([z.enum(['Site','Office','WFH','Hybrid','Field']),z.literal(''),z.null()]).optional().transform(v=>v?v:null),
      accessMode:z.enum(['ess_now','preboarding_doj','biometric_whatsapp_only']).optional(),
      defaultShiftMasterId:optId,
      biometricCode:optStr(64),
      dateOfBirth:z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/),z.null(),z.literal('')]).optional(),
      birthday:z.union([z.string().regex(/^\d{2}-\d{2}$/),z.null(),z.literal('')]).optional()
    }).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q=>{
      const c=req.user.company_id;
      const cur=await q('SELECT id,employee_number,first_name,last_name,display_name,email,phone,whatsapp_number,work_mode_default,access_mode,default_shift_master_id,biometric_code,date_of_birth,birthday_mmdd,external_source,COALESCE(row_version,1) AS row_version FROM employees WHERE id=? AND company_id=?',[id,c]);
      if(!cur.length)throw fail('Employee not found.',404);
      const curVer=Number(cur[0].row_version||1);
      if(d.rowVersion!==undefined&&curVer!==d.rowVersion){
        throw fail('This profile was updated by another user. Refresh and try again.',409);
      }
      checkExternalMasterProfileLock(cur[0],d);
      const nextNum=d.employeeNumber??cur[0].employee_number;
      if(nextNum.toLowerCase()!==cur[0].employee_number.toLowerCase()){
        const dup=await q('SELECT id FROM employees WHERE company_id=? AND LOWER(employee_number)=LOWER(?) AND id<>?',[c,nextNum,id]);
        if(dup.length)throw fail(`Employee code ${nextNum} is already in use.`,409);
      }
      let nextFirst=cur[0].first_name;
      let nextLast=cur[0].last_name;
      let nextName=cur[0].display_name;
      if(d.firstName!==undefined||d.lastName!==undefined||d.displayName!==undefined){
        const resolved=resolveEmployeeName({
          firstName:d.firstName!==undefined?(d.firstName||''):(d.displayName!==undefined?'':cur[0].first_name),
          lastName:d.lastName!==undefined?(d.lastName||''):(d.displayName!==undefined?'':cur[0].last_name),
          displayName:d.displayName!==undefined?d.displayName:''
        });
        nextFirst=resolved.firstName;
        nextLast=resolved.lastName;
        nextName=resolved.displayName;
      }
      const nextEmail=d.email??cur[0].email;
      const nextPhone=d.phone!==undefined?d.phone:cur[0].phone;
      const nextWhatsapp=d.whatsappNumber!==undefined?d.whatsappNumber:cur[0].whatsapp_number;
      const nextWorkMode=d.workModeDefault!==undefined?d.workModeDefault:cur[0].work_mode_default;
      const nextAccessMode=d.accessMode!==undefined?d.accessMode:(cur[0].access_mode||'ess_now');
      const nextShiftId=d.defaultShiftMasterId!==undefined?(d.defaultShiftMasterId||null):cur[0].default_shift_master_id;
      const nextBioCode=d.biometricCode!==undefined?d.biometricCode:cur[0].biometric_code;
      let nextDob=cur[0].date_of_birth||null;
      let nextBday=cur[0].birthday_mmdd||null;
      if(d.dateOfBirth!==undefined){
        if(d.dateOfBirth){
          const parsed=parseDobAndBirthday({dateOfBirth:d.dateOfBirth});
          nextDob=parsed.dateOfBirth;
          nextBday=parsed.birthdayMmdd;
        }else{
          nextDob=null;
          if(d.birthday===undefined)nextBday=null;
        }
      }
      if(d.birthday!==undefined&&!d.dateOfBirth){
        nextBday=d.birthday||null;
      }
      await q('UPDATE employees SET employee_number=?,first_name=?,last_name=?,display_name=?,email=?,phone=?,whatsapp_number=?,work_mode_default=?,access_mode=?,default_shift_master_id=?,biometric_code=?,date_of_birth=?,birthday_mmdd=?,row_version=? WHERE id=? AND company_id=?',[nextNum,nextFirst,nextLast,nextName,nextEmail,nextPhone,nextWhatsapp,nextWorkMode,nextAccessMode,nextShiftId,nextBioCode,nextDob,nextBday,curVer+1,id,c]);
      await audit(q,req.user,'employee.updated',id);
    });
    res.status(204).end();
  }));
  // Inline correction of current Org Placement (Site / Department / Designation / Reporting Manager) with optimistic locking.
  app.patch('/api/employees/:id/placement',auth,can('people.write'),wrap(async(req,res)=>{
    const id=z.string().uuid().parse(req.params.id);
    const d=z.object({
      rowVersion:z.coerce.number().int().min(1).optional(),
      siteId:z.string().uuid(),
      departmentId:optId,
      designationId:optId,
      managerEmployeeId:z.union([z.string().uuid(),z.null(),z.literal('')]).optional()
    }).parse(req.body);
    let nextVer=1;
    await requestScopedDb(db,req.user).transaction(async q=>{
      const c=req.user.company_id;
      const emp=await q('SELECT id,external_source,COALESCE(row_version,1) AS row_version FROM employees WHERE id=? AND company_id=?',[id,c]);
      if(!emp.length)throw fail('Employee not found.',404);
      checkExternalMasterPlacementLock(emp[0]);
      const curVer=Number(emp[0].row_version||1);
      if(d.rowVersion!==undefined&&curVer!==d.rowVersion){
        throw fail('This profile was updated by another user. Refresh and try again.',409);
      }
      await checkRefs(q,c,{siteId:d.siteId,departmentId:d.departmentId,designationId:d.designationId});
      const open=await q('SELECT a.id FROM employments em JOIN employee_assignments a ON a.employment_id=em.id WHERE em.employee_id=? AND em.company_id=? AND a.company_id=? AND a.effective_to IS NULL ORDER BY a.effective_from DESC LIMIT 1',[id,c,c]);
      if(!open.length)throw fail('No open assignment found for this employee. Use Rehire or Transfer instead.',409);
      await q('UPDATE employee_assignments SET site_id=?,department_id=?,designation_id=? WHERE id=? AND company_id=?',[d.siteId,d.departmentId||null,d.designationId||null,open[0].id,c]);
      if(d.managerEmployeeId!==undefined){
        const mgrId=d.managerEmployeeId||null;
        if(!mgrId){
          if(db.provider==='mssql')await q('EXEC dbo.inattend_scoped_delete_reporting_line ?, ?',[id,c]);
          else await q('DELETE FROM reporting_lines WHERE company_id=? AND employee_id=?',[c,id]);
        }else{
          if(mgrId===id)throw fail('An employee cannot report to themselves.',400);
          const mgr=await q('SELECT id FROM employees WHERE id=? AND company_id=? AND status=?',[mgrId,c,'Active']);
          if(!mgr.length)throw fail('Selected manager was not found or is inactive.',404);
          const mgrAcct=await q("SELECT u.id FROM employee_accounts a JOIN users u ON u.id=a.user_id AND u.company_id=a.company_id LEFT JOIN role_assignments g ON g.user_id=u.id AND g.company_id=a.company_id AND g.role='manager' WHERE a.company_id=? AND a.employee_id=? AND (u.role='manager' OR g.role='manager')",[c,mgrId]);
          if(!mgrAcct.length)throw fail('Selected manager does not have a manager sign-in account yet.',400);
          const existingLine=await q('SELECT employee_id FROM reporting_lines WHERE company_id=? AND employee_id=?',[c,id]);
          if(existingLine.length)await q('UPDATE reporting_lines SET manager_employee_id=? WHERE company_id=? AND employee_id=?',[mgrId,c,id]);
          else await q('INSERT INTO reporting_lines(employee_id,company_id,manager_employee_id) VALUES(?,?,?)',[id,c,mgrId]);
        }
      }
      nextVer=curVer+1;
      await q('UPDATE employees SET row_version=? WHERE id=? AND company_id=?',[nextVer,id,c]);
      await audit(q,req.user,'employee.placement_updated',id);
    });
    res.json({rowVersion:nextVer});
  }));
  // Pre-separation impact check so HR sees blockers (direct reports, pending leave, future shifts, linked login).
  app.get('/api/employees/:id/exit-check',auth,can('people.read'),wrap(async(req,res)=>{
    const c=req.user.company_id,id=z.string().uuid().parse(req.params.id),t=today();
    const emp=await qExists(requestScopedDb(db,req.user).query,id,c);
    if(!emp)throw fail('Employee not found.',404);
    const [reports,pendingLeave,futureShifts,account,pendingAssets,activeLoans,openOffboarding]=await Promise.all([
      requestScopedDb(db,req.user).query('SELECT e.id,e.display_name,e.employee_number FROM reporting_lines r JOIN employees e ON e.id=r.employee_id AND e.company_id=r.company_id WHERE r.manager_employee_id=? AND r.company_id=? AND e.status=?',[id,c,'Active']),
      requestScopedDb(db,req.user).query('SELECT COUNT(*) AS count FROM leave_requests WHERE employee_id=? AND company_id=? AND status=?',[id,c,'Pending']),
      requestScopedDb(db,req.user).query('SELECT COUNT(*) AS count FROM active_shift_rosters WHERE employee_id=? AND company_id=? AND shift_date>?',[id,c,t]),
      requestScopedDb(db,req.user).query('SELECT u.username FROM employee_accounts a JOIN users u ON u.id=a.user_id AND u.company_id=a.company_id WHERE a.employee_id=? AND a.company_id=?',[id,c]),
      requestScopedDb(db,req.user).query("SELECT COUNT(*) AS count FROM company_assets WHERE company_id=? AND assigned_employee_id=? AND status='Assigned'",[c,id]).catch(()=>[{count:0}]),
      requestScopedDb(db,req.user).query("SELECT COUNT(*) AS count FROM employee_loans WHERE company_id=? AND employee_id=? AND status IN ('Active','Paused')",[c,id]).catch(()=>[{count:0}]),
      requestScopedDb(db,req.user).query("SELECT id,status FROM offboarding_cases WHERE company_id=? AND employee_id=? AND status NOT IN ('Completed','Cancelled') ORDER BY created_at DESC LIMIT 1",[c,id]).catch(()=>[])
    ]);
    res.json({
      directReports:reports,
      pendingLeaveCount:Number(pendingLeave[0]?.count||0),
      futureShiftsCount:Number(futureShifts[0]?.count||0),
      linkedUsername:account[0]?.username||null,
      pendingAssetsCount:Number(pendingAssets[0]?.count||0),
      activeLoansCount:Number(activeLoans[0]?.count||0),
      openOffboardingCase:openOffboarding[0]||null
    });
  }));
  async function qExists(q,id,c){const r=await q('SELECT id FROM employees WHERE id=? AND company_id=?',[id,c]);return r[0]||null;}
  // Bulk CSV employee import with dry-run validation and atomic insert.
  app.post('/api/employees/import',auth,can('people.write'),wrap(async(req,res)=>{
    const rowSchema=z.object({
      employeeNumber:text(1,64),
      displayName:text(1,150),
      email:z.string().trim().email().max(190),
      phone:z.string().trim().max(40).optional().default(''),
      whatsappNumber:z.string().trim().max(40).optional().default(''),
      hireDate:isoDate.optional().or(z.literal('').transform(()=>undefined)),
      site:z.string().trim().max(150).optional().default(''),
      department:z.string().trim().max(150).optional().default(''),
      designation:z.string().trim().max(150).optional().default(''),
      costCentre:z.string().trim().max(150).optional().default(''),
      employmentType:z.string().trim().max(150).optional().default(''),
      workMode:z.string().trim().max(40).optional().default(''),
      accessMode:z.string().trim().max(40).optional().default(''),
      biometricCode:z.string().trim().max(64).optional().default('')
    });
    const body=z.object({rows:z.array(z.unknown()).min(1).max(250),dryRun:z.boolean().optional().default(false)}).parse(req.body);
    const c=req.user.company_id,t=today();
    const [existingEmps,sites,masters]=await Promise.all([
      requestScopedDb(db,req.user).query('SELECT LOWER(employee_number) AS num FROM employees WHERE company_id=?',[c]),
      requestScopedDb(db,req.user).query('SELECT id,code,name FROM sites WHERE company_id=? AND status=?',[c,'Active']),
      requestScopedDb(db,req.user).query('SELECT id,kind,code,name FROM org_masters WHERE company_id=? AND status=?',[c,'Active'])
    ]);
    if(!sites.length)throw fail('Create at least one active site before importing employees.',400);
    const defaultSite=sites[0];
    const usedNums=new Set(existingEmps.map(x=>x.num));
    const seenBatch=new Set();
    const matchSite=v=>{if(!v)return defaultSite;const k=v.toLowerCase();return sites.find(s=>s.code.toLowerCase()===k||s.name.toLowerCase()===k)||null};
    const matchMaster=(kind,v)=>{if(!v)return null;const k=v.toLowerCase();return masters.find(m=>m.kind===kind&&(m.code.toLowerCase()===k||m.name.toLowerCase()===k))||null};
    const normalizeWorkMode=v=>{
      if(!v)return 'Site';
      const k=v.toLowerCase().replace(/[^a-z]/g,'');
      if(['site','sitegeofence','onsite','geofence'].includes(k))return 'Site';
      if(['office'].includes(k))return 'Office';
      if(['hybrid'].includes(k))return 'Hybrid';
      if(['wfh','remote','workfromhome'].includes(k))return 'WFH';
      if(['field','fieldduty'].includes(k))return 'Field';
      return null;
    };
    const normalizeAccessMode=v=>{
      if(!v)return 'ess_now';
      const k=v.toLowerCase().replace(/[^a-z]/g,'');
      if(['ess','essnow','active','activateess','activateessloginnow'].includes(k))return 'ess_now';
      if(['preboarding','preboardingdoj','preboard','doj'].includes(k))return 'preboarding_doj';
      if(['biometric','whatsapp','biometriconly','whatsapponly','biometricwhatsapponly'].includes(k))return 'biometric_whatsapp_only';
      return null;
    };
    const results=[];
    const ready=[];
    body.rows.forEach((raw,idx)=>{
      const parsed=rowSchema.safeParse(raw);
      if(!parsed.success){
        results.push({row:idx+1,ok:false,employeeNumber:String(raw?.employeeNumber||''),displayName:String(raw?.displayName||''),error:parsed.error.issues[0]?.message||'Invalid row fields.'});
        return;
      }
      const r=parsed.data,numKey=r.employeeNumber.toLowerCase();
      if(usedNums.has(numKey)){results.push({row:idx+1,ok:false,employeeNumber:r.employeeNumber,displayName:r.displayName,error:'Employee code already exists.'});return;}
      if(seenBatch.has(numKey)){results.push({row:idx+1,ok:false,employeeNumber:r.employeeNumber,displayName:r.displayName,error:'Duplicate employee code inside CSV.'});return;}
      const site=matchSite(r.site);
      if(!site){results.push({row:idx+1,ok:false,employeeNumber:r.employeeNumber,displayName:r.displayName,error:`Unknown active site "${r.site}".`});return;}
      const dept=r.department?matchMaster('department',r.department):null;
      if(r.department&&!dept){results.push({row:idx+1,ok:false,employeeNumber:r.employeeNumber,displayName:r.displayName,error:`Unknown active department "${r.department}".`});return;}
      const desig=r.designation?matchMaster('designation',r.designation):null;
      if(r.designation&&!desig){results.push({row:idx+1,ok:false,employeeNumber:r.employeeNumber,displayName:r.displayName,error:`Unknown active designation "${r.designation}".`});return;}
      const cc=r.costCentre?matchMaster('cost_centre',r.costCentre):null;
      if(r.costCentre&&!cc){results.push({row:idx+1,ok:false,employeeNumber:r.employeeNumber,displayName:r.displayName,error:`Unknown active cost centre "${r.costCentre}".`});return;}
      const empType=r.employmentType?matchMaster('employment_type',r.employmentType):null;
      if(r.employmentType&&!empType){results.push({row:idx+1,ok:false,employeeNumber:r.employeeNumber,displayName:r.displayName,error:`Unknown active employment type "${r.employmentType}".`});return;}
      const wm=normalizeWorkMode(r.workMode);
      if(!wm){results.push({row:idx+1,ok:false,employeeNumber:r.employeeNumber,displayName:r.displayName,error:`Unknown work mode "${r.workMode}". Use Site, Office, Hybrid, WFH, or Field.`});return;}
      const am=normalizeAccessMode(r.accessMode);
      if(!am){results.push({row:idx+1,ok:false,employeeNumber:r.employeeNumber,displayName:r.displayName,error:`Unknown access mode "${r.accessMode}". Use ess_now, preboarding_doj, or biometric_whatsapp_only.`});return;}
      seenBatch.add(numKey);
      ready.push({
        employeeNumber:r.employeeNumber,displayName:r.displayName,email:r.email,
        phone:r.phone||null,whatsappNumber:r.whatsappNumber||r.phone||null,
        workModeDefault:wm,accessMode:am,biometricCode:r.biometricCode||null,
        hireDate:r.hireDate||t,siteId:site.id,departmentId:dept?.id,designationId:desig?.id,costCentreId:cc?.id,employmentTypeId:empType?.id
      });
      results.push({row:idx+1,ok:true,employeeNumber:r.employeeNumber,displayName:r.displayName,siteName:site.name,departmentName:dept?.name||null,designationName:desig?.name||null,accessMode:am});
    });
    const invalidCount=results.filter(x=>!x.ok).length;
    if(body.dryRun)return res.json({dryRun:true,total:results.length,valid:ready.length,invalid:invalidCount,results});
    if(invalidCount>0)return res.status(400).json({error:`Fix ${invalidCount} invalid row(s) before importing.`,total:results.length,valid:ready.length,invalid:invalidCount,results});
    await requestScopedDb(db,req.user).transaction(async q=>{
      const now=new Date().toISOString();
      for(const item of ready){
        const id=randomUUID();
        const names=resolveEmployeeName({displayName:item.displayName});
        const empStatus=item.accessMode==='preboarding_doj'?'Preboarding':'Active';
        await q(
          'INSERT INTO employees(id,company_id,employee_number,first_name,last_name,display_name,email,phone,whatsapp_number,work_mode_default,access_mode,biometric_code,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [id,c,item.employeeNumber,names.firstName,names.lastName,names.displayName,item.email,item.phone,item.whatsappNumber,item.workModeDefault,item.accessMode,item.biometricCode,empStatus,now]
        );
        await createEmployment(q,req.user,id,item);
        await initializePreboardingForEmployee(q,c,id);
      }
      await audit(q,req.user,'employee.bulk_imported',`${ready.length}`);
    });
    res.status(201).json({imported:ready.length,results});
  }));
  // Effective-dated transfer: closes the current assignment the day before and opens a new one. History is never rewritten.
  app.post('/api/employees/:id/transfer',auth,can('people.write'),wrap(async(req,res)=>{
    const d=z.object({effectiveFrom:isoDate,siteId:z.string().uuid(),departmentId:optId,designationId:optId,costCentreId:optId}).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q=>{
      const c=req.user.company_id;
      await q('UPDATE companies SET name=name WHERE id=?',[c]);
      const emp=await q('SELECT id FROM employees WHERE id=? AND company_id=? AND status=?',[req.params.id,c,'Active']);if(!emp.length)throw fail('Active employee not found.',404);
      await checkRefs(q,c,d);
      const open=await q('SELECT em.id AS employment_id,em.start_date,a.id,a.effective_from,a.department_id,a.designation_id,a.cost_centre_id FROM employments em JOIN employee_assignments a ON a.employment_id=em.id AND a.effective_to IS NULL WHERE em.employee_id=? AND em.company_id=? AND em.end_date IS NULL',[req.params.id,c]);
      if(!open.length)throw fail('No open employment for this employee.',409);
      if(d.effectiveFrom<=open[0].effective_from)throw fail(`Transfer date must be after the current assignment start (${open[0].effective_from}).`,400);
      const exits=await q("SELECT last_working_day FROM offboarding_cases WHERE employee_id=? AND company_id=? AND status NOT IN ('Completed','Cancelled')",[req.params.id,c]);
      if(exits.some(x=>d.effectiveFrom>x.last_working_day))throw fail('Transfer date is after the planned last working day.',409);
      // A partial change (e.g. promotion) retains omitted fields. Explicit blanks clear them.
      for(const [key,column] of [['departmentId','department_id'],['designationId','designation_id'],['costCentreId','cost_centre_id']]){
        if(!Object.hasOwn(req.body,key))d[key]=open[0][column];
      }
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
    await requestScopedDb(db,req.user).transaction(async q=>{
      const c=req.user.company_id;
      await q('UPDATE companies SET name=name WHERE id=?',[c]);
      const open=await q('SELECT em.id,em.start_date FROM employments em JOIN employees e ON e.id=em.employee_id WHERE em.employee_id=? AND em.company_id=? AND em.end_date IS NULL AND e.status=?',[req.params.id,c,'Active']);
      if(!open.length)throw fail('Active employment not found.',404);
      if(d.lastWorkingDate<open[0].start_date)throw fail('Last working day is before the employment start.',400);
      if((await q('SELECT id FROM employee_assignments WHERE employment_id=? AND company_id=? AND effective_from>?',[open[0].id,c,d.lastWorkingDate])).length)throw fail('Last working day precedes an existing assignment.',409);
      if((await q("SELECT id FROM offboarding_cases WHERE employee_id=? AND company_id=? AND status NOT IN ('Completed','Cancelled')",[req.params.id,c])).length)throw fail('Finish or cancel the open offboarding case first.',409);
      const reports=await q('SELECT r.employee_id FROM reporting_lines r JOIN employees x ON x.id=r.employee_id WHERE r.manager_employee_id=? AND r.company_id=? AND x.status=?',[req.params.id,c,'Active']);
      if(reports.length)throw fail(`Reassign ${reports.length} direct report(s) before separating this manager.`,409);
      await q('UPDATE employments SET end_date=?,end_reason=? WHERE id=?',[d.lastWorkingDate,d.reason,open[0].id]);
      await q('UPDATE employee_assignments SET effective_to=? WHERE employment_id=? AND effective_to IS NULL',[d.lastWorkingDate,open[0].id]);
      await q('UPDATE employees SET status=? WHERE id=? AND company_id=?',['Separated',req.params.id,c]);
      // Security safeguard: revoke company-scoped manager grants immediately; self-service endpoints also enforce status='Active'.
      if(db.provider==='mssql'){
        const linked=await q('SELECT user_id FROM employee_accounts WHERE employee_id=? AND company_id=?',[req.params.id,c]);
        for(const row of linked){if(db.singleIdentityRouting)await q('EXEC dbo.inattend_single_identity_revoke_manager ?,?,?,?',[req.sessionTokenHash,req.user.id,c,row.user_id]);else await q('EXEC dbo.inattend_scoped_revoke_role_assignment ?, ?, ?',[row.user_id,c,'manager']);}
      }else{
        await q('DELETE FROM role_assignments WHERE user_id IN (SELECT user_id FROM employee_accounts WHERE employee_id=? AND company_id=?) AND company_id=? AND role=?',[req.params.id,c,c,'manager']);
      }
      await audit(q,req.user,'employee.separated',req.params.id);
    });
    res.status(204).end();
  }));
  // Rehire opens a new employment span for the same person; it never duplicates the employee record.
  app.post('/api/employees/:id/rehire',auth,can('people.write'),wrap(async(req,res)=>{
    const d=z.object({hireDate:isoDate,siteId:z.string().uuid(),departmentId:optId,designationId:optId,costCentreId:optId,employmentTypeId:optId}).parse(req.body);
    await requestScopedDb(db,req.user).transaction(async q=>{
      const c=req.user.company_id,e=await q('SELECT status FROM employees WHERE id=? AND company_id=?',[req.params.id,c]);if(!e.length)throw fail('Employee not found.',404);if(e[0].status==='Active')throw fail('Employee is already active.',409);
      const last=await q('SELECT MAX(end_date) AS last FROM employments WHERE employee_id=? AND company_id=?',[req.params.id,c]);if(last[0]?.last&&d.hireDate<=last[0].last)throw fail(`Rehire date must be after the previous last working day (${last[0].last}).`,400);
      await createEmployment(q,req.user,req.params.id,d);
      await q('UPDATE employees SET status=? WHERE id=? AND company_id=?',['Active',req.params.id,c]);
      await audit(q,req.user,'employee.rehired',req.params.id);
    });
    res.status(204).end();
  }));

  // Organization reporting chart directory. Accessible to HR/org readers and linked employees; blocked for isolated system_admin.
  app.get('/api/org/chart',auth,wrap(async(req,res)=>{
    const c=req.user.company_id;
    const perms=new Set(req.user.permissions||[]);
    if(!perms.has('org.read')&&!perms.has('people.read')){
      const linked=await requestScopedDb(db,req.user).query('SELECT employee_id FROM employee_accounts WHERE user_id=? AND company_id=?',[req.user.id,c]);
      if(!linked.length)throw fail('Organization chart access requires employee or HR permissions.',403);
    }
    const t=today();
    const [nodes,sites,departments]=await Promise.all([
      requestScopedDb(db,req.user).query(`
        SELECT e.id,e.employee_number,e.display_name,e.email,e.phone,e.work_mode_default,e.status,
          rl.manager_employee_id AS manager_id,
          a.site_id,s.name AS site_name,s.code AS site_code,
          a.department_id,dp.name AS department_name,dp.code AS department_code,
          a.designation_id,dg.name AS designation_name
        FROM employees e
        LEFT JOIN reporting_lines rl ON rl.employee_id=e.id AND rl.company_id=e.company_id
        LEFT JOIN employee_assignments a ON a.employee_id=e.id AND a.company_id=e.company_id
          AND a.effective_from<=? AND (a.effective_to IS NULL OR a.effective_to>=?)
        LEFT JOIN sites s ON s.id=a.site_id AND s.company_id=e.company_id
        LEFT JOIN org_masters dp ON dp.id=a.department_id AND dp.company_id=e.company_id
        LEFT JOIN org_masters dg ON dg.id=a.designation_id AND dg.company_id=e.company_id
        WHERE e.company_id=? AND e.status='Active'
        ORDER BY e.display_name
      `,[t,t,c]),
      requestScopedDb(db,req.user).query('SELECT id,code,name FROM sites WHERE company_id=? AND status=? ORDER BY name',[c,'Active']),
      requestScopedDb(db,req.user).query('SELECT id,code,name FROM org_masters WHERE company_id=? AND kind=? AND status=? ORDER BY name',[c,'department','Active'])
    ]);
    res.json({nodes,sites,departments});
  }));

  // Organization display defaults. Any signed-in user may read them; only settings.org may change them.
  const appearance=z.object({theme:z.enum(['light','dark','system']).optional(),palette:z.string().regex(/^[a-z-]{1,24}$/).optional(),density:z.enum(['compact','comfortable']).optional(),pageSize:z.union([z.literal(10),z.literal(25),z.literal(50),z.literal(100)]).optional(),numberFormat:z.enum(['indian','international']).optional(),highlightExceptions:z.boolean().optional(),sidebarCollapsed:z.boolean().optional()}).strict();
  const brandingSchema=z.object({logoDataUrl:z.string().max(800000).nullable().optional(),shortLogoDataUrl:z.string().max(800000).nullable().optional(),whiteLabel:z.boolean().optional()}).strict();
  app.get('/api/org/settings',auth,wrap(async(req,res)=>{
    const [rows,branding]=await Promise.all([
      requestScopedDb(db,req.user).query('SELECT data,updated_at FROM company_settings WHERE company_id=?',[req.user.company_id]),
      loadCompanyBranding(requestScopedDb(db,req.user).query,req.user.company_id),
    ]);
    let data={};try{data=rows.length?JSON.parse(rows[0].data):{}}catch{}
    res.json({appearance:data.appearance||{},branding,updatedAt:rows[0]?.updated_at||null});
  }));
  app.put('/api/org/settings/appearance',auth,can('settings.org'),wrap(async(req,res)=>{
    const d=appearance.parse(req.body),now=new Date().toISOString();
    await requestScopedDb(db,req.user).transaction(async q=>{const rows=await q('SELECT data FROM company_settings WHERE company_id=?',[req.user.company_id]);let data={};try{data=rows.length?JSON.parse(rows[0].data):{}}catch{}data.appearance=d;
      if(rows.length)await q('UPDATE company_settings SET data=?,updated_at=?,updated_by=? WHERE company_id=?',[JSON.stringify(data),now,req.user.id,req.user.company_id]);else await q('INSERT INTO company_settings(company_id,data,updated_at,updated_by) VALUES(?,?,?,?)',[req.user.company_id,JSON.stringify(data),now,req.user.id]);
      await audit(q,req.user,'settings.appearance_updated',req.user.company_id)});
    res.status(204).end();
  }));
  app.put('/api/org/settings/branding',auth,can('settings.org','company.configure','access.admins'),wrap(async(req,res)=>{
    const d=brandingSchema.parse(req.body||{});
    let branding;
    await requestScopedDb(db,req.user).transaction(async q=>{
      branding=await saveCompanyBranding(q,{companyId:req.user.company_id,userId:req.user.id,logoDataUrl:d.logoDataUrl,shortLogoDataUrl:d.shortLogoDataUrl,whiteLabel:d.whiteLabel,audit});
    });
    res.json({branding});
  }));
}
