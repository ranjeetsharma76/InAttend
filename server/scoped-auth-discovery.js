import {discoveredCompanyIdentity} from './db-scoped-view.js';

// These are fixed, minimal projections evaluated under each configured company
// principal. They never use a request-supplied company or bypass tenant RLS.
const OPERATIONS = Object.freeze({
 login:{args:1,sql:'SELECT id,company_id FROM users WHERE username=? AND company_id=?'},
 session:{args:2,sql:'SELECT u.id,u.company_id FROM sessions s JOIN users u ON u.id=s.user_id AND s.company_id=u.company_id WHERE s.token_hash=? AND s.expires_at>? AND u.company_id=?'},
 logout:{args:1,sql:'SELECT u.id,u.company_id FROM sessions s JOIN users u ON u.id=s.user_id AND s.company_id=u.company_id WHERE s.token_hash=? AND u.company_id=?'},
 reset:{args:1,sql:'SELECT id,company_id,user_id FROM password_reset_tokens WHERE token_hash=? AND company_id=?'},
 device:{args:1,sql:'SELECT device_id,company_id FROM device_credentials WHERE token_hash=? AND company_id=?'},
 recoveryUsername:{args:1,sql:"SELECT id,company_id FROM users WHERE LOWER(username)=? AND COALESCE(status,'Active')='Active' AND company_id=?"},
 recoveryEmail:{args:1,sql:"SELECT u.id,u.company_id FROM users u JOIN employee_accounts ea ON ea.user_id=u.id AND ea.company_id=u.company_id JOIN employees e ON e.id=ea.employee_id AND e.company_id=ea.company_id WHERE LOWER(e.email)=? AND COALESCE(u.status,'Active')='Active' AND u.company_id=? LIMIT 2"},
 roleCompanies:{args:1,sql:'SELECT DISTINCT company_id FROM role_assignments WHERE user_id=? AND company_id=?'},
 alertCompanies:{args:0,many:true,sql:'SELECT DISTINCT company_id FROM alert_scheduler_config WHERE (digest_enabled=1 OR device_monitor_enabled=1) AND company_id=?'},
 digestEmail:{args:0,many:true,requireId:true,sql:'SELECT id,company_id FROM digest_configs WHERE is_enabled=1 AND email_enabled=1 AND company_id=?'},
 digestWhatsapp:{args:0,many:true,requireId:true,sql:'SELECT id,company_id FROM digest_configs WHERE is_enabled=1 AND whatsapp_enabled=1 AND company_id=?'},
});

export const isScopedAuthDiscovery = operation => Object.hasOwn(OPERATIONS, operation);

function configuredCompanies(db){
 const ids=typeof db.configuredCompanyIds==='function'?db.configuredCompanyIds():null;
 if(!Array.isArray(ids)||ids.length===0||ids.length>1000||new Set(ids.map(id=>String(id).toLowerCase())).size!==ids.length)
  throw new Error('Scoped discovery requires a complete configured company identity inventory.');
 return ids;
}

export async function discoverScopedCompanies(db){
 const result=[];
 for(const company of configuredCompanies(db)){
  const identity=await discoveredCompanyIdentity(db,company);
  const rows=await db.scopedTransaction(identity,q=>q('SELECT id FROM companies WHERE id=?',[company]));
  if(!Array.isArray(rows)||rows.length!==1||typeof rows[0]?.id!=='string'||rows[0].id.toLowerCase()!==company.toLowerCase())
   throw new Error('Configured company is not visible through its scoped identity.');
  result.push({id:rows[0].id});
 }
 return result;
}

export async function discoverScopedAuth(db, operation, args = []) {
 const spec=OPERATIONS[operation];
 if(!spec||!Array.isArray(args)||args.length!==spec.args)throw new Error('Invalid scoped discovery operation.');
 const ids=configuredCompanies(db);
 const results=[];
 for(const company of ids){
  const identity=await discoveredCompanyIdentity(db,company);
  const transaction=db.scopedDiscoveryTransaction === undefined ? db.scopedTransaction : db.scopedDiscoveryTransaction;
  if(typeof transaction!=='function')throw new Error('Scoped discovery transaction is unavailable.');
  const rows=await transaction.call(db,identity,q=>q(spec.sql,[...args,company]),operation);
  if(!Array.isArray(rows)||rows.some(row=>typeof row?.company_id!=='string'||row.company_id.toLowerCase()!==company.toLowerCase()||(spec.requireId&&(typeof row.id!=='string'||!row.id))))
   throw new Error('Scoped discovery returned an invalid company identity.');
  results.push(...rows);
  if(operation!=='roleCompanies'&&!spec.many&&results.length>1)throw new Error('Scoped discovery returned an ambiguous identity.');
 }
 return results;
}
