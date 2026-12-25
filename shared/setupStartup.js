// A finished configuration is ready only after the running server has switched
// to SQL Server and reports that no administrator recovery is required.
export function isMssqlStartupReady(status) {
  return status?.dbProvider==='mssql' && status.setupRequired===false && status.setupRecoveryRequired===false;
}
