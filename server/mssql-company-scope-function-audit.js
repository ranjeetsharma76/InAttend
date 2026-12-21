// A pinned function definition is necessary but does not certify its privileges or deployment.
export async function inspectCompanyScopeFunction(adminQuery,runtimeQuery,bootstrapQuery,expectedHash){
 const bad={ok:false};
 if(![adminQuery,runtimeQuery,bootstrapQuery].every(x=>typeof x==='function')||typeof expectedHash!=='string'||!/^[0-9a-f]{64}$/.test(expectedHash))return bad;
 const rows=await adminQuery("SELECT COALESCE(o.principal_id,s.principal_id) AS owner_id,OBJECTPROPERTY(o.object_id,N'IsSchemaBound') AS schema_bound,m.execute_as_principal_id AS execute_as_id,(SELECT COUNT(*) FROM sys.crypt_properties c WHERE c.class=1 AND c.major_id=o.object_id) AS signatures,LOWER(CONVERT(varchar(64),HASHBYTES('SHA2_256',m.definition),2)) AS definition_hash FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id JOIN sys.sql_modules m ON m.object_id=o.object_id WHERE s.name=N'dbo' AND o.name=N'inattend_company_scope_authorized' AND o.type=N'IF'");
 if(!Array.isArray(rows)||rows.length!==1||Number(rows[0].owner_id)!==1||Number(rows[0].schema_bound)!==1||rows[0].execute_as_id!==null||rows[0].signatures!==0||rows[0].definition_hash!==expectedHash)return bad;
 for(const query of [runtimeQuery,bootstrapQuery]){
  const p=await query("SELECT HAS_PERMS_BY_NAME(N'dbo.inattend_company_scope_authorized',N'OBJECT',N'SELECT') AS can_select,HAS_PERMS_BY_NAME(N'dbo.inattend_company_scope_authorized',N'OBJECT',N'ALTER') AS can_alter,HAS_PERMS_BY_NAME(N'dbo.inattend_company_scope_authorized',N'OBJECT',N'CONTROL') AS can_control");
  if(p?.length!==1||![1,true].includes(p[0].can_select)||![0,false].includes(p[0].can_alter)||![0,false].includes(p[0].can_control))return bad;
 }
 return {ok:true};
}
