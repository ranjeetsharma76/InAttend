// Check the actual SQL Server connection, not a configuration label.
export async function assertMssqlRuntimeIdentity(query) {
  const rows=await query("SELECT IS_ROLEMEMBER(N'db_owner') AS db_owner, IS_SRVROLEMEMBER(N'sysadmin') AS sysadmin, HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CONTROL') AS database_control");
  if(!Array.isArray(rows)||rows.length!==1||['db_owner','sysadmin','database_control'].some(key=>![0,false].includes(rows[0]?.[key])))
    throw new Error('SQL Server runtime must be a verifiably restricted identity without db_owner, sysadmin, or database CONTROL.');
}
