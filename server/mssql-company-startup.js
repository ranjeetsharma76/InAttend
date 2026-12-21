// The database-per-company architecture is not yet approved for startup.
// This guard runs before any SQL connection or application listener is opened.
export function assertCompanyDatabaseStartupClosed(env=process.env){
 const value=env.INATTEND_MSSQL_DATABASE_PER_COMPANY;
 if(value===undefined||value==='')return;
 if(value!=='1')throw new Error('Invalid database-per-company startup configuration.');
 if((env.DB_PROVIDER||'sqlite')!=='mssql')throw new Error('Database-per-company routing requires SQL Server.');
 throw new Error('SQL Server database-per-company startup is closed pending the no-RLS go-live gate and production verification.');
}
