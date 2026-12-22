import {randomUUID} from 'node:crypto';

const fail=(message,status,code)=>Object.assign(new Error(message),{status,code});
const kinds={mapping:{table:'external_code_mappings',flag:'is_active'},connection:{table:'integration_connections',flag:'is_enabled'}};

// The route has already checked the caller's company permission. Recheck the
// live session and lock the record so revocation and concurrent edits serialize.
export async function changeSingleIdentityArchive({db,user,sessionTokenHash,id,kind,restore,rowVersion,reason,audit}){
 const spec=kinds[kind],tenant=user?.tenant_id,company=user?.company_id,actor=user?.id;
 if(!spec||typeof tenant!=='string'||typeof company!=='string'||typeof actor!=='string'||typeof sessionTokenHash!=='string'||!sessionTokenHash||typeof audit!=='function')throw fail('Verified session and company are required.',409,'INTEGRATION_SCOPE_UNAVAILABLE');
 const now=new Date().toISOString();
 if(typeof db.refreshCompanyInventory==='function')await db.refreshCompanyInventory({force:true});
 return db.scopedTransaction(user,async q=>{
  const session=await q("SELECT s.user_id FROM sessions s WITH (UPDLOCK,HOLDLOCK) JOIN users u ON u.id=s.user_id AND u.company_id=s.company_id WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>? AND COALESCE(u.status,'Active')='Active'",[sessionTokenHash,actor,now]);
  if(session.length!==1)throw fail('The authenticated session is no longer active.',401,'SESSION_EXPIRED');
  const rows=await q(`SELECT id,company_id,row_version,archived_at,archive_previous_active,${spec.flag} FROM ${spec.table} WITH (UPDLOCK,HOLDLOCK) WHERE id=? AND tenant_id=? AND (company_id=? OR company_id IS NULL)`,[id,tenant,company]);
  if(rows.length!==1)throw fail('Integration record not found.',404,'NOT_FOUND');
  const row=rows[0];
  const organizationWide=row.company_id===null;
  if(organizationWide){
   const ids=typeof db.configuredCompanyIds==='function'?db.configuredCompanyIds():null;
   if(!Array.isArray(ids)||!ids.length||ids.length>1000||!Array.isArray(user.companies)||ids.some(id=>!user.companies.some(c=>String(c).toLowerCase()===String(id).toLowerCase())))throw fail('Organization-wide administrator access is required.',403,'ORGANIZATION_ADMIN_REQUIRED');
   const roles=await q(`SELECT DISTINCT company_id FROM role_assignments WITH (UPDLOCK,HOLDLOCK) WHERE user_id=? AND role='system_admin' AND site_id IS NULL AND company_id IN (${ids.map(()=>'?').join(',')})`,[actor,...ids]);
   const allowed=new Set(roles.map(r=>String(r.company_id).toLowerCase()));
   if(ids.some(id=>!allowed.has(String(id).toLowerCase())))throw fail('Organization-wide administrator access is required.',403,'ORGANIZATION_ADMIN_REQUIRED');
  }
  if(Number(row.row_version)!==rowVersion)throw fail('Record changed; refresh and retry.',409,'VERSION_CONFLICT');
  if(restore?!row.archived_at:!!row.archived_at)throw fail(restore?'Record is not archived.':'Record is already archived.',409,'ARCHIVE_STATE_CONFLICT');
  if(restore&&![0,1].includes(Number(row.archive_previous_active)))throw fail('Previous state is unavailable.',409,'ARCHIVE_STATE_INVALID');
  if(restore&&(row.archive_previous_active===null||row.archive_previous_active===undefined))throw fail('Previous state is unavailable.',409,'ARCHIVE_STATE_INVALID');
  const value=restore?Number(row.archive_previous_active):0;
  const where=organizationWide?'company_id IS NULL':'company_id=?';
  const changed=await q(`UPDATE ${spec.table} SET ${spec.flag}=?,archived_at=?,archive_previous_active=?,row_version=row_version+1,updated_by=?,updated_at=? OUTPUT INSERTED.id WHERE id=? AND tenant_id=? AND ${where} AND row_version=?`,[value,restore?null:now,restore?null:Number(row[spec.flag]),actor,now,id,tenant,...(organizationWide?[]:[company]),rowVersion]);
  if(changed.length!==1)throw fail('Record changed; refresh and retry.',409,'VERSION_CONFLICT');
  await q('INSERT INTO integration_archive_events(id,tenant_id,company_id,record_id,record_kind,action,reason,actor_id,occurred_at) VALUES(?,?,?,?,?,?,?,?,?)',[randomUUID(),tenant,company,id,kind,restore?'restored':'archived',reason,actor,now]);
  await audit(q,user,`integration.${kind}_${restore?'restored':'archived'}`,id);
  return {id,rowVersion:rowVersion+1,archivedAt:restore?null:now};
 });
}
