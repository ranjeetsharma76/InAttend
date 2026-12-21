// Read-only comparison against a separately reviewed release manifest.
// A matching hash alone does not approve a procedure or its execution chain.
const names=Object.freeze(['login','session','logout','roleCompanies'].map(n=>`inattend_company_discover_${n}`));
const failure={ok:false,proceduresChecked:0};

export async function inspectCompanyDiscoveryProcedures(adminQuery,bootstrapQuery,manifest,runtimeQuery){
 if(typeof adminQuery!=='function'||typeof bootstrapQuery!=='function'||typeof runtimeQuery!=='function'||!manifest||typeof manifest!=='object'||Array.isArray(manifest)||
    Object.keys(manifest).length!==names.length||names.some(n=>typeof manifest[n]!=='string'||!/^[0-9a-f]{64}$/.test(manifest[n])))return failure;
 const rows=await adminQuery("SELECT s.name AS schema_name,p.name AS proc_name,COALESCE(p.principal_id,s.principal_id) AS owner_id,m.execute_as_principal_id AS execute_as_id,(SELECT COUNT(*) FROM sys.crypt_properties c WHERE c.class=1 AND c.major_id=p.object_id) AS signatures,LOWER(CONVERT(varchar(64),HASHBYTES('SHA2_256',m.definition),2)) AS definition_hash FROM sys.procedures p JOIN sys.schemas s ON s.schema_id=p.schema_id LEFT JOIN sys.sql_modules m ON m.object_id=p.object_id WHERE p.is_ms_shipped=0 ORDER BY s.name,p.name");
 if(!Array.isArray(rows)||!rows.length||rows.some(r=>typeof r.schema_name!=='string'||typeof r.proc_name!=='string'||
   !/^[A-Za-z0-9_]+$/.test(r.schema_name)||!/^[A-Za-z0-9_]+$/.test(r.proc_name)))return failure;
 const objects=rows.map(r=>`[${r.schema_name}].[${r.proc_name}]`);
 if(new Set(objects.map(x=>x.toLowerCase())).size!==objects.length)return failure;
 for(const name of names){
  const matches=rows.filter(r=>r.schema_name==='dbo'&&r.proc_name===name);
  if(matches.length!==1||Number(matches[0].owner_id)!==1||matches[0].execute_as_id!==null||matches[0].signatures!==0||matches[0].definition_hash!==manifest[name])return failure;
 }
 let checked=0,ok=true;
 for(let i=0;i<objects.length;i+=120){
  const chunk=objects.slice(i,i+120);
  const sql=`SELECT v.object_name,HAS_PERMS_BY_NAME(v.object_name,N'OBJECT',N'EXECUTE') AS can_execute,HAS_PERMS_BY_NAME(v.object_name,N'OBJECT',N'ALTER') AS can_alter,HAS_PERMS_BY_NAME(v.object_name,N'OBJECT',N'CONTROL') AS can_control FROM (VALUES ${chunk.map(()=>'(?)').join(',')}) AS v(object_name)`;
  const found=await bootstrapQuery(sql,chunk),runtime=await runtimeQuery(sql,chunk);
  if(!Array.isArray(found)||found.length!==chunk.length||!Array.isArray(runtime)||runtime.length!==chunk.length)return {ok:false,proceduresChecked:checked};
  const result=new Map(found.map(r=>[r.object_name,r])),runtimeResult=new Map(runtime.map(r=>[r.object_name,r]));
  if(result.size!==chunk.length||runtimeResult.size!==chunk.length)return {ok:false,proceduresChecked:checked};
  for(const object of chunk){checked++;const expected=names.some(n=>object===`[dbo].[${n}]`),row=result.get(object),run=runtimeResult.get(object),value=row?.can_execute;
   if(expected?!(value===1||value===true):!(value===0||value===false))ok=false;
   if(!row||!run||![row.can_alter,row.can_control,run.can_alter,run.can_control].every(v=>v===0||v===false))ok=false;
  }
 }
 return {ok,proceduresChecked:checked};
}
