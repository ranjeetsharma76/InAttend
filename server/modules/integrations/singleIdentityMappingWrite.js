import {randomUUID} from 'node:crypto';
import {requireCompanyOwnedIntegration} from './archiveBoundary.js';

const fail=(message,status,code)=>Object.assign(new Error(message),{status,code});

// The authenticated request and company scope are supplied by the route. SQL
// constraints and an atomic version predicate protect competing writers.
export async function writeSingleIdentityMapping({db,user,input,id,audit,sessionTokenHash}){
 if(!user?.tenant_id||!user?.company_id||!user?.id||typeof audit!=='function'||typeof sessionTokenHash!=='string'||!sessionTokenHash)throw new Error('Verified mapping identity is required.');
 if(input.scope!=='company')requireCompanyOwnedIntegration(null);
 if(id&&!Number.isSafeInteger(input.rowVersion))throw fail('A mapping version is required.',400,'VERSION_REQUIRED');
 const now=new Date().toISOString(),recordId=id||randomUUID();
 return db.scopedTransaction(user,async q=>{
  const sessions=await q("SELECT s.user_id FROM sessions s WITH (UPDLOCK,HOLDLOCK) JOIN users u ON u.id=s.user_id AND u.company_id=s.company_id WHERE s.token_hash=? AND s.user_id=? AND s.expires_at>? AND COALESCE(u.status,'Active')='Active'",[sessionTokenHash,user.id,now]);
  if(sessions.length!==1)throw fail('The authenticated session is no longer active.',401,'SESSION_EXPIRED');
  if(id){
   const current=await q('SELECT id,archived_at,row_version FROM external_code_mappings WITH (UPDLOCK,HOLDLOCK) WHERE id=? AND tenant_id=? AND company_id=?',[id,user.tenant_id,user.company_id]);
   if(current.length!==1)throw fail('Code mapping not found.',404,'NOT_FOUND');
   if(current[0].archived_at)throw fail('Restore the mapping before editing.',409,'INTEGRATION_ARCHIVED');
   if(Number(current[0].row_version)!==input.rowVersion)throw fail('Code mapping was updated by another administrator.',409,'VERSION_CONFLICT');
   const updated=await q('UPDATE external_code_mappings SET external_source=?,category=?,external_code=?,internal_code=?,is_active=?,row_version=row_version+1,updated_by=?,updated_at=? OUTPUT INSERTED.id WHERE id=? AND tenant_id=? AND company_id=? AND row_version=?',[input.externalSource,input.category,input.externalCode,input.internalCode,input.isActive?1:0,user.id,now,id,user.tenant_id,user.company_id,input.rowVersion]);
   if(updated.length!==1)throw fail('Code mapping was updated by another administrator.',409,'VERSION_CONFLICT');
  }else{
   const duplicate=await q('SELECT id FROM external_code_mappings WITH (UPDLOCK,HOLDLOCK) WHERE tenant_id=? AND company_id=? AND external_source=? AND category=? AND external_code=?',[user.tenant_id,user.company_id,input.externalSource,input.category,input.externalCode]);
   if(duplicate.length)throw fail('Mapping already exists.',409,'DUPLICATE_MAPPING');
   await q('INSERT INTO external_code_mappings(id,tenant_id,company_id,external_source,category,external_code,internal_code,is_active,row_version,updated_by,updated_at) VALUES(?,?,?,?,?,?,?,?,1,?,?)',[recordId,user.tenant_id,user.company_id,input.externalSource,input.category,input.externalCode,input.internalCode,input.isActive?1:0,user.id,now]);
  }
  await audit(q,user,`integration.code_mapping_${id?'updated':'created'}`,recordId);
  return {id:recordId,tenantId:user.tenant_id,companyId:user.company_id,externalSource:input.externalSource,category:input.category,externalCode:input.externalCode,internalCode:input.internalCode,isActive:input.isActive,rowVersion:id?input.rowVersion+1:1,updatedAt:now};
 });
}
