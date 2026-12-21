// Explicit startup selection remains closed until the independent release gate is complete.
// This guard runs before opening a database, migration, scheduler or listener.
export function assertSingleOrgStartupClosed(env=process.env){
 const value=env.INATTEND_MSSQL_SINGLE_ORG;
 if(value===undefined||value==='')return;
 if(value!=='1')throw new Error('Invalid SQL Server single-organization startup configuration.');
 if((env.DB_PROVIDER||'sqlite')!=='mssql')throw new Error('Single-organization SQL Server mode requires SQL Server.');
 throw new Error('SQL Server single-organization startup remains closed pending independent grant, application isolation and recovery verification.');
}
