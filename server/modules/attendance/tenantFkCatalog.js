// Read-only catalog inspection. An absent or invisible constraint never passes.
export async function inspectTenantFlagForeignKeys(query,provider){
 if(provider==='postgres'){
  const rows=await query(`SELECT c.conname AS constraint_name, rn.nspname AS target_schema,
    rt.relname AS target_table, ra.attname AS target_column,
    array_length(c.conkey,1) AS column_count, c.convalidated AS trusted
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class st ON st.oid=c.conrelid
    JOIN pg_catalog.pg_namespace sn ON sn.oid=st.relnamespace
    JOIN pg_catalog.pg_attribute sa ON sa.attrelid=st.oid AND sa.attnum=ANY(c.conkey)
    JOIN pg_catalog.pg_class rt ON rt.oid=c.confrelid
    JOIN pg_catalog.pg_namespace rn ON rn.oid=rt.relnamespace
    JOIN pg_catalog.pg_attribute ra ON ra.attrelid=rt.oid AND ra.attnum=c.confkey[1]
    WHERE c.contype='f' AND sn.nspname='public' AND st.relname='tenant_module_flags' AND sa.attname='tenant_id'`,[]);
  return {visibilityVerified:true,rows};
 }
 if(provider==='mssql'){
  const [visibility]=await query("SELECT HAS_PERMS_BY_NAME('dbo.tenant_module_flags','OBJECT','VIEW DEFINITION') AS can_inspect",[]);
  if(Number(visibility?.can_inspect)!==1)return {visibilityVerified:false,rows:[]};
  const rows=await query(`SELECT fk.name AS constraint_name, SCHEMA_NAME(rt.schema_id) AS target_schema,
    rt.name AS target_table, rc.name AS target_column,
    (SELECT COUNT(*) FROM sys.foreign_key_columns allcols WHERE allcols.constraint_object_id=fk.object_id) AS column_count,
    CASE WHEN fk.is_disabled=0 AND fk.is_not_trusted=0 THEN 1 ELSE 0 END AS trusted
    FROM sys.foreign_keys fk JOIN sys.foreign_key_columns fc ON fc.constraint_object_id=fk.object_id
    JOIN sys.tables st ON st.object_id=fc.parent_object_id JOIN sys.columns sc ON sc.object_id=st.object_id AND sc.column_id=fc.parent_column_id
    JOIN sys.tables rt ON rt.object_id=fc.referenced_object_id JOIN sys.columns rc ON rc.object_id=rt.object_id AND rc.column_id=fc.referenced_column_id
    WHERE SCHEMA_NAME(st.schema_id)='dbo' AND st.name='tenant_module_flags' AND sc.name='tenant_id'`,[]);
  return {visibilityVerified:true,rows};
 }
 throw new Error('Foreign-key catalog inspection requires PostgreSQL or SQL Server.');
}

export function assessTenantFlagForeignKeys(catalog,provider){
 if(!catalog?.visibilityVerified)return ['Cannot verify foreign-key catalog visibility for tenant_module_flags.'];
 const rows=catalog.rows||[],schema=provider==='postgres'?'public':'dbo';
 if(rows.length!==1)return [`Expected exactly one verified tenant_module_flags.tenant_id foreign key; found ${rows.length}.`];
 const fk=rows[0];
 if(fk.target_schema!==schema||fk.target_table!=='inattend_tenants'||fk.target_column!=='id'||Number(fk.column_count)!==1||![true,1,'1'].includes(fk.trusted))
  return [`tenant_module_flags.tenant_id foreign key ${fk.constraint_name||'(unknown)'} does not enforce a trusted reference to ${schema}.inattend_tenants(id).`];
 return [];
}
