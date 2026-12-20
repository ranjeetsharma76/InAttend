import {randomUUID} from 'node:crypto';

export const FLAG_FIELDS=['id','tenant_id','company_id','module_key','is_entitled','is_enabled','mode_code','effective_from','disabled_reason','row_version','updated_by','updated_at'];
export const normalizeFlag=(row,tenant)=>{
 if(!row||typeof row!=='object'||FLAG_FIELDS.some(key=>!Object.hasOwn(row,key)))throw new Error('Flag fields are missing or invalid.');
 for(const key of ['effective_from','updated_at'])
  if(row[key]!=null&&typeof row[key]!=='string')throw new Error(`Flag ${key} requires a lossless string; driver-converted dates are unsupported.`);
 for(const key of ['id','tenant_id','module_key','updated_at'])
  if(typeof row[key]!=='string'||!row[key].trim())throw new Error(`Flag ${key} must be a non-empty string.`);
 if(typeof tenant!=='string'||!tenant.trim())throw new Error('Flag tenant_id must be a non-empty string.');
 for(const key of ['company_id','mode_code','effective_from','disabled_reason','updated_by']){
  if(row[key]!==null&&typeof row[key]!=='string')throw new Error(`Flag ${key} must be a string or null.`);
  if(['company_id','effective_from'].includes(key)&&row[key]!==null&&!row[key].trim())throw new Error(`Flag ${key} must not be empty.`);
 }
 for(const key of ['is_entitled','is_enabled'])
  if(![true,false,0,1].includes(row[key]))throw new Error(`Flag ${key} must be a boolean or 0/1.`);
 if(!Number.isSafeInteger(row.row_version)||row.row_version<1)throw new Error('Flag row_version must be a positive integer.');
 return Object.fromEntries(FLAG_FIELDS.map(key=>{
 const value=row[key];
 return [key,key==='tenant_id'?tenant:['is_entitled','is_enabled'].includes(key)?Number(value):value];
}));};
const keyOf=row=>JSON.stringify([row.tenant_id,row.company_id??null,row.module_key]);

// Legacy tenant IDs are company IDs. Consolidating multiple such namespaces
// into one v2 tenant cannot preserve their effective scopes automatically.
export function assertSingleCompanyTenants(memberships,companies){
 const companyIds=new Set(companies.map(row=>row.id)),seenCompanies=new Set(),seenTenants=new Set();
 if(!companyIds.size)throw new Error('An empty company inventory cannot establish backfill readiness.');
 for(const row of memberships){
  if(!companyIds.has(row.company_id)||seenCompanies.has(row.company_id))throw new Error('Every company must have an active approved tenant mapping before backfill.');
  if(seenTenants.has(row.tenant_id))throw new Error('A multi-company tenant requires explicit module flag reconciliation.');
  seenCompanies.add(row.company_id);seenTenants.add(row.tenant_id);
 }
 if(seenCompanies.size!==companyIds.size)throw new Error('Every company must have an active approved tenant mapping before backfill.');
}

export async function inspectSqliteFlagCopy(q){
  const legacy=await q('SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,effective_from,disabled_reason,row_version,updated_by,updated_at FROM tenant_module_flags ORDER BY id');
  const memberships=await q("SELECT m.company_id,m.tenant_id FROM inattend_company_tenants m JOIN inattend_tenants t ON t.id=m.tenant_id WHERE t.status='Active' ORDER BY m.company_id");
  const companies=await q('SELECT id FROM companies');
  const history=await q('SELECT id,tenant_id FROM module_flag_audit');
  const staged=await q('SELECT id,tenant_id,company_id,module_key,is_entitled,is_enabled,mode_code,effective_from,disabled_reason,row_version,updated_by,updated_at FROM tenant_module_flags_v2 ORDER BY id');
  assertSingleCompanyTenants(memberships,companies);
  const mapping=new Map(memberships.map(row=>[row.company_id,row.tenant_id]));
  const tenantIds=new Set(memberships.map(row=>row.tenant_id));
  for(const row of history){
   if((mapping.has(row.tenant_id)&&mapping.get(row.tenant_id)!==row.tenant_id)||!tenantIds.has(row.tenant_id))throw new Error('Historical module audit records require tenant reconciliation before backfill.');
  }
  const expected=new Map(),identities=new Set(),owners=new Set();
  for(const row of legacy){
   const tenant=mapping.get(row.tenant_id);
   if(!tenant)throw new Error(`Legacy tenant ${row.tenant_id} has no active approved company mapping.`);
   if(row.company_id&&mapping.get(row.company_id)!==tenant)throw new Error(`Company override ${row.id} does not belong to the mapped tenant.`);
   const converted=normalizeFlag(row,tenant),key=keyOf(converted);
   if(![0,1].includes(converted.is_entitled)||![0,1].includes(converted.is_enabled)||!Number.isSafeInteger(converted.row_version)||converted.row_version<1)throw new Error(`Legacy flag ${row.id} has invalid state or version.`);
   if(expected.has(key)||identities.has(converted.id))throw new Error('Conflicting module flags require explicit reconciliation before backfill.');
   expected.set(key,converted);identities.add(converted.id);owners.add(row.tenant_id);
  }
  const existing=new Map();
  for(const row of staged){
   const converted=normalizeFlag(row,row.tenant_id),key=keyOf(converted),expectedRow=expected.get(key);
   if(!expectedRow||JSON.stringify(expectedRow)!==JSON.stringify(converted)||existing.has(key))throw new Error('Staged flags differ from the legacy source; backfill is blocked.');
   existing.set(key,converted);
  }
  const missing=[...expected].filter(([key])=>!existing.has(key)).map(([,row])=>row);
  return {legacy,staged,memberships,owners,missing,alreadyCopied:existing.size};
}

// Preview-only: the legacy table remains untouched, and each transaction either
// copies every missing row plus audit records or commits nothing.
export async function backfillSqliteModuleFlags(db,{apply=false,actorId,reason}={}){
 if(db.provider!=='sqlite')throw new Error('Module flag backfill is verified only for SQLite.');
 return db.transaction(q=>copyFlagPlan(q,{apply,actorId,reason,action:'module_flags.preview_backfill'}));
}

export async function copyFlagPlan(q,{apply=false,actorId,reason,action}={}){
 if(apply&&(!String(actorId||'').trim()||String(actorId).length>64||!String(reason||'').trim()||String(reason).length>64))throw new Error('An actor and a reason of at most 64 characters are required.');
  const {legacy,owners,missing,alreadyCopied}=await inspectSqliteFlagCopy(q);
  if(apply&&missing.length){
   for(const row of missing)await q(`INSERT INTO tenant_module_flags_v2(${FLAG_FIELDS.join(',')}) VALUES(${FLAG_FIELDS.map(()=>'?').join(',')})`,FLAG_FIELDS.map(key=>row[key]));
   const now=new Date().toISOString();
   for(const company of owners)await q('INSERT INTO audit_events(id,company_id,actor_id,action,target_id,occurred_at) VALUES(?,?,?,?,?,?)',
    [randomUUID(),company,String(actorId),action,String(reason),now]);
  }
  return {sourceRows:legacy.length,alreadyCopied,toCopy:missing.length,applied:apply?missing.length:0};
}
