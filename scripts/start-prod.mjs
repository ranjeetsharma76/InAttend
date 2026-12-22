// Cross-platform production entrypoint (works identically on Windows PowerShell/cmd and POSIX shells).
if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'production';
}
const {prepareServiceSqlCredential}=await import('../server/mssql-service-recovery.js');
await prepareServiceSqlCredential();
await import('../server/index.js');
