// Synthetic fixture-only permission smoke; this is not the application matrix.
import {assertPartialP0Identity} from './mssql-p0-intent.mjs';

export async function runP0PrivilegeSmoke({intent,observed,passwords,driver}){
 assertPartialP0Identity(intent,observed);
 if(!driver?.ConnectionPool||Object.values(observed.loginSids).some(s=>s===null))throw new Error('Fixture principals are incomplete.');
 const roles=['migration','bootstrap','runtime'],pools=[];
 const guard=key=>`IF CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${intent.server}' OR DB_NAME()<>N'${intent.names.database}' OR DB_ID()<>${observed.databaseId} OR SUSER_SID()<>${intent.loginSids[key]} THROW 51000,'Fixture identity mismatch',1;
IF NOT EXISTS(SELECT 1 FROM sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${intent.marker}') THROW 51000,'Fixture marker mismatch',1;`;
 try{
  for(const key of roles){
   if(typeof passwords?.[key]!=='string'||!/^T[a-f0-9]{40}!a9$/.test(passwords[key]))throw new Error('Fixture credentials are invalid.');
   const pool=new driver.ConnectionPool({server:'127.0.0.1',database:intent.names.database,user:intent.names[key],password:passwords[key],options:{encrypt:true,trustServerCertificate:true},pool:{min:0,max:1}});
   pools.push(pool);await pool.connect();
   const r=await pool.request().query(`${guard(key)} SELECT IS_ROLEMEMBER(N'db_owner') AS isOwner,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE') AS canCreate;`);
   const row=r.recordset?.[0],expected=key==='migration'?1:0;
   if(Number(row?.isOwner)!==expected||Number(row?.canCreate)!==expected)throw new Error('Fixture database privileges are incorrect.');
  }
  await pools[0].request().query(`${guard('migration')} CREATE TABLE dbo.p0_guard_probe(id int NOT NULL PRIMARY KEY); INSERT dbo.p0_guard_probe(id) VALUES (1); GRANT SELECT ON dbo.p0_guard_probe TO [${intent.names.bootstrap}]; GRANT SELECT ON dbo.p0_guard_probe TO [${intent.names.runtime}];`);
  for(const [index,key] of [[1,'bootstrap'],[2,'runtime']]){
   const r=await pools[index].request().query(`${guard(key)} SELECT HAS_PERMS_BY_NAME(N'dbo.p0_guard_probe',N'OBJECT',N'SELECT') canRead,HAS_PERMS_BY_NAME(N'dbo.p0_guard_probe',N'OBJECT',N'DELETE') canDelete,(SELECT COUNT(*) FROM dbo.p0_guard_probe) AS [rowCount];`);
   const row=r.recordset?.[0];if(Number(row?.canRead)!==1||Number(row?.canDelete)!==0||Number(row?.rowCount)!==1)throw new Error('Fixture restricted permissions are incorrect.');
   let denied=false;try{await pools[index].request().query(`${guard(key)} DELETE FROM dbo.p0_guard_probe WHERE id=1;`)}catch(error){if(error?.number===229||error?.originalError?.info?.number===229)denied=true;else throw error}
   if(!denied)throw new Error('Fixture DELETE was unexpectedly permitted.');
  }
  return {migrationOwner:true,bootstrapReadOnly:true,runtimeReadOnly:true,deleteDenied:true};
 }finally{for(const pool of pools.reverse())await pool.close()}
}
