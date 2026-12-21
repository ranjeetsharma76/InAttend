import {randomUUID} from 'node:crypto';

const fail=(message,status,code)=>Object.assign(new Error(message),{status,code});
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();

export async function writeCompanyMapping({db,user,input,id,sessionTokenHash}){
 if(db.provider!=='mssql'||!Number.isSafeInteger(db.schemaVersion)||db.schemaVersion<130||typeof db.personMappingIdentity!=='function'||!user?.tenant_id||!user?.company_id||!user?.id)
  throw fail('Mapping writes require a verified person-bound database identity.',409,'MAPPING_SCOPE_UNAVAILABLE');
 if(id&&!Number.isSafeInteger(input.rowVersion))throw fail('A mapping version is required.',400,'VERSION_REQUIRED');
 const recordId=id||randomUUID(),version=id?input.rowVersion:0;
  const rows=await db.personMappingIdentity({user,sessionTokenHash,id:recordId,version,input});
  if(!Array.isArray(rows)||rows.length!==1)throw new Error('Invalid scoped mapping write result.');
  const r=rows[0];
  const errors={NOT_FOUND:['Code mapping not found.',404,'NOT_FOUND'],ARCHIVED:['Restore the mapping before editing.',409,'INTEGRATION_ARCHIVED'],VERSION_CONFLICT:['Code mapping was updated by another administrator.',409,'VERSION_CONFLICT'],DUPLICATE:['Mapping already exists.',409,'DUPLICATE_MAPPING']};
  if(errors[r.status])throw fail(...errors[r.status]);
  if(r.status!=='OK'||!same(r.id,recordId)||!same(r.tenant_id,user.tenant_id)||!same(r.company_id,user.company_id)||Number(r.row_version)!==version+1||typeof r.updated_at!=='string')throw new Error('Invalid scoped mapping write result.');
  return {id:recordId,tenantId:user.tenant_id,companyId:user.company_id,externalSource:input.externalSource,category:input.category,externalCode:input.externalCode,internalCode:input.internalCode,isActive:input.isActive,rowVersion:version+1,updatedAt:r.updated_at};
}
