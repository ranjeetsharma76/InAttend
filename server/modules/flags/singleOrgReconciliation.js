// Pure review plan. It never writes flags or authorizes a cutover.
import {FLAG_FIELDS,normalizeFlag} from './sqliteFlagBackfill.js';
import {MODULE_BY_KEY} from '../../../shared/modules/catalogData.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const natural=r=>JSON.stringify([r.company_id?.toLowerCase()??null,r.module_key.toLowerCase()]);
const same=(a,b)=>FLAG_FIELDS.every(key=>a[key]===b[key]);

export function planSingleOrgFlagReconciliation({organizationId,organizations,companies,memberships,legacy,staged,settings,history}){
 const blockers=[],missing=[],expected=new Map(),target=new Map(),derived=[];
 if(!uuid.test(organizationId||'')||![organizations,companies,memberships,legacy,staged,settings,history].every(Array.isArray))throw new Error('Invalid reconciliation inventory.');
 const org=organizationId.toLowerCase(),companyMap=new Map();
 if(organizations.length!==1||String(organizations[0]?.id||'').toLowerCase()!==org||organizations[0]?.status!=='Active')blockers.push('Exactly one matching active organization is required.');
 for(const row of companies){
  if(!uuid.test(row?.id||'')||companyMap.has(row.id.toLowerCase()))throw new Error('Invalid company inventory.');
  companyMap.set(row.id.toLowerCase(),row.id);
 }
 if(!companyMap.size)throw new Error('Company inventory is empty.');
 const seen=new Set();
 for(const row of memberships){
  const id=String(row?.company_id||'').toLowerCase();
  if(!companyMap.has(id)||seen.has(id)||String(row?.tenant_id||'').toLowerCase()!==org||row?.status!=='Active')blockers.push('Company membership is missing, duplicated, inactive or belongs to another organization.');
  else seen.add(id);
 }
 if(seen.size!==companyMap.size||memberships.length!==companyMap.size)blockers.push('Every company must have exactly one active organization membership.');
 for(const row of history){
  const owner=String(row?.tenant_id||'').toLowerCase(),company=row?.company_id==null?null:String(row.company_id).toLowerCase();
  if(typeof row?.id!=='string'||!row.id||owner!==org||companyMap.has(owner)||(company&&!companyMap.has(company)))blockers.push('Historical module audit entries require explicit organization reconciliation.');
 }
 const settingsSeen=new Set();
 for(const row of settings){
  const company=String(row?.company_id||'').toLowerCase();
  if(!companyMap.has(company)||settingsSeen.has(company)){blockers.push('Company settings have an unknown or duplicate owner.');continue}settingsSeen.add(company);
  let parsed;try{parsed=JSON.parse(row.data)}catch{blockers.push(`Company ${company} settings are invalid JSON.`);continue}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)){blockers.push(`Company ${company} settings are invalid.`);continue}
  if(Object.hasOwn(parsed,'features'))blockers.push(`Company ${company} has legacy feature settings requiring explicit reconciliation.`);
 }
 const identities=new Set();
 for(const row of legacy){
  let converted;try{converted=normalizeFlag(row,organizationId)}catch{blockers.push('A legacy flag has invalid or missing fields.');continue}
  if(!/^[A-Z0-9_]{1,64}$/.test(converted.module_key)||!MODULE_BY_KEY[converted.module_key]){blockers.push(`Legacy flag ${row.id} has an unknown or noncanonical module.`);continue}
  const oldTenant=row.tenant_id.toLowerCase(),sourceCompany=row.company_id?.toLowerCase()??null;
  if(oldTenant===org&&companyMap.has(oldTenant)){blockers.push(`Legacy flag ${row.id} has an ambiguous organization/company identity.`);continue}
  if(oldTenant!==org&&!companyMap.has(oldTenant)){blockers.push(`Legacy flag ${row.id} has an unrecognized owner.`);continue}
  if(sourceCompany&&(!companyMap.has(sourceCompany)||(oldTenant!==org&&oldTenant!==sourceCompany))){blockers.push(`Legacy flag ${row.id} has an ambiguous company owner.`);continue}
  converted.company_id=sourceCompany?companyMap.get(sourceCompany):(oldTenant===org?null:companyMap.get(oldTenant));
  const key=natural(converted),id=converted.id.toLowerCase();
  if(expected.has(key)||identities.has(id)){blockers.push(`Legacy flag ${row.id} conflicts with another effective scope.`);continue}
  identities.add(id);expected.set(key,converted);
  if(oldTenant!==org)derived.push(converted);
 }
 for(const row of derived){
  const module=MODULE_BY_KEY[row.module_key];
  if(expected.has(natural({...row,company_id:null})))blockers.push(`Module ${row.module_key} mixes organization defaults with legacy company defaults.`);
  if(Boolean(row.is_entitled)!==Boolean(module.defaultEntitled))blockers.push(`Company flag ${row.id} needs explicit entitlement reconciliation.`);
 }
 for(const row of staged){
  let converted;try{converted=normalizeFlag(row,row.tenant_id)}catch{blockers.push('A staged flag has invalid or missing fields.');continue}
  const key=natural(converted),source=expected.get(key);
  if(target.has(key)||!source||!same(source,converted)){blockers.push(`Staged flag ${row.id} does not exactly match the planned source.`);continue}
  target.set(key,converted);
 }
 for(const [key,row] of expected)if(!target.has(key))missing.push(row);
 const ready=blockers.length===0;
 return {ready,releaseApproved:false,sourceRows:legacy.length,stagedRows:staged.length,alreadyCopied:target.size,toCopy:ready?missing.length:0,blockers:[...new Set(blockers)],missing:ready?missing:[]};
}
