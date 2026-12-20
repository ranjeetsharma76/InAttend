import {discoveredCompanyIdentity,requestScopedDb} from './db-scoped-view.js';
import {scheduledCompanyDb} from './modules/digest/scheduledCompanyDb.js';
import {discover} from './bootstrap-discovery.js';

// SQL Server sessions carry an explicit company_id. Reject legacy null or
// inconsistent assignments rather than authenticating across company scopes.
export function sessionAuthSql(provider){
 const base='SELECT users.id, users.company_id, users.username, users.display_name, users.role, users.status, sessions.session_id, sessions.last_seen_at FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>? AND users.id=? AND users.company_id=?';
 return provider==='mssql'?`${base} AND sessions.company_id=users.company_id`:base;
}

// A token hash is resolved through the bootstrap connection; its user and home
// company come only from the database, never from the request body or headers.
export async function revokeSessionByHash(db,hash){
 const rows=await discover(db,'logout',[hash]);
 if(!rows.length)return;
 const user=rows[0];
 const identity=await discoveredCompanyIdentity(db,user.company_id);
 const scoped=requestScopedDb(db,identity);
 if(db.provider==='mssql'){
  await scoped.query('EXEC dbo.inattend_revoke_session ?, ?',[hash,user.id]);
  return;
 }
 await scoped.query('DELETE FROM sessions WHERE token_hash=? AND user_id=?',[hash,user.id]);
}

// Company discovery remains a bootstrap responsibility; each deletion runs
// under the company's own principal and verified tenant where enabled.
export async function pruneExpiredSessions(db,cutoff=new Date().toISOString()){
 const companies=await discover(db,'companies');
 const errors=[];
 for(const company of companies){
  try{
   const scoped=scheduledCompanyDb(db,company.id);
   if(db.provider==='mssql'){
    await scoped.query('EXEC dbo.inattend_prune_expired_sessions ?, ?',[cutoff,company.id]);
    continue;
   }
   await scoped.query('DELETE FROM sessions WHERE expires_at<=? AND user_id IN (SELECT id FROM users WHERE company_id=?)',[cutoff,company.id]);
  }catch(error){errors.push({companyId:company.id,error:error.message});}
 }
 return {companiesChecked:companies.length,errors};
}
