// Read-only evidence, not a proof that policy predicates are correct.
export async function inspectRuntimeIsolation(query,provider){
 if(provider==='mssql'){
  const [visibility]=await query("SELECT HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','VIEW DEFINITION') AS visible, HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','ALTER') AS can_alter, IS_MEMBER('db_owner') AS is_owner",[]);
  if(Number(visibility?.visible)!==1)throw new Error('Database-wide VIEW DEFINITION is required to inspect SQL Server policy coverage.');
  const tables=await query(`SELECT s.name AS schema_name,t.name AS table_name,
   HAS_PERMS_BY_NAME(QUOTENAME(s.name)+'.'+QUOTENAME(t.name),'OBJECT','DELETE') AS can_delete,
   MAX(CASE WHEN p.is_enabled=1 AND sp.predicate_type_desc='FILTER' THEN 1 ELSE 0 END) AS has_filter,
   MAX(CASE WHEN p.is_enabled=1 AND sp.predicate_type_desc='BLOCK' AND sp.operation_desc='AFTER INSERT' THEN 1 ELSE 0 END) AS has_insert_block,
   MAX(CASE WHEN p.is_enabled=1 AND sp.predicate_type_desc='BLOCK' AND sp.operation_desc='AFTER UPDATE' THEN 1 ELSE 0 END) AS has_update_block
   FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id
   JOIN sys.columns c ON c.object_id=t.object_id AND c.name='company_id'
   LEFT JOIN sys.security_predicates sp ON sp.target_object_id=t.object_id
   LEFT JOIN sys.security_policies p ON p.object_id=sp.object_id
   WHERE s.name='dbo' AND t.is_ms_shipped=0 GROUP BY s.name,t.name ORDER BY s.name,t.name`,[]);
  return assessInventory(provider,visibility,tables);
 }
 if(provider==='postgres'){
  const [identity]=await query(`SELECT r.rolsuper AS is_super,r.rolbypassrls AS bypass_rls,
   has_schema_privilege(current_user,'public','CREATE') AS can_create
   FROM pg_catalog.pg_roles r WHERE r.rolname=current_user`,[]);
  const tables=await query(`SELECT n.nspname AS schema_name,c.relname AS table_name,
   c.relrowsecurity AS has_filter,c.relforcerowsecurity AS force_rls,
   pg_has_role(current_user,c.relowner,'MEMBER') AS is_owner,
   has_table_privilege(current_user,c.oid,'DELETE') AS can_delete,
   EXISTS(SELECT 1 FROM pg_catalog.pg_policies p WHERE p.schemaname=n.nspname AND p.tablename=c.relname AND p.cmd IN ('ALL','INSERT')) AS has_insert_block,
   EXISTS(SELECT 1 FROM pg_catalog.pg_policies p WHERE p.schemaname=n.nspname AND p.tablename=c.relname AND p.cmd IN ('ALL','UPDATE')) AS has_update_block
   FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attname='company_id' AND a.attnum>0 AND NOT a.attisdropped
   WHERE n.nspname='public' AND c.relkind IN ('r','p') ORDER BY n.nspname,c.relname`,[]);
  return assessInventory(provider,identity,tables);
 }
 throw new Error('Runtime isolation inventory requires PostgreSQL or SQL Server.');
}

function flag(value){if(value===true||value===1||value==='1')return true;if(value===false||value===0||value==='0')return false;return null}
export function assessInventory(provider,identity,tables){
 const problems=[];
 if(!identity||!Array.isArray(tables)||!tables.length)problems.push('Identity or company-table inventory is missing.');
 const risky=provider==='mssql'?['can_alter','is_owner']:['is_super','bypass_rls','can_create'];
 for(const key of risky)if(flag(identity?.[key])!==false)problems.push(`Runtime ${key} is enabled or unverified.`);
 const result=(tables||[]).map(row=>{
  const missing=[];
  for(const key of ['has_filter','has_insert_block','has_update_block'])if(flag(row[key])!==true)missing.push(key);
  if(provider==='postgres'&&flag(row.force_rls)!==true)missing.push('force_rls');
  if(provider==='postgres'&&flag(row.is_owner)!==false)missing.push('owner_or_unknown');
  if(flag(row.can_delete)!==false)missing.push('delete_allowed_or_unknown');
  if(missing.length)problems.push(`${row.schema_name}.${row.table_name}: ${missing.join(', ')}`);
  return {schema:row.schema_name,table:row.table_name,missing};
 });
 return {provider,tables:result,problems,complete:false,notChecked:[
  'Policy predicate correctness, effective tenant isolation, and role inheritance require live adversarial tests.',
  'Tables without a direct company_id, tenant-wide shared rows, startup identities and stored-procedure grants require separate review.',
  'Read-only inventory does not prove complete catalog or row visibility or absence of all DDL privileges.'
 ]};
}
