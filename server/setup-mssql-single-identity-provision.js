import {randomBytes} from 'node:crypto';
import {buildMssqlConnectionString} from './setup-mssql-routes.js';
import {buildSingleIdentityProvisionPlan} from './setup-mssql-single-identity.js';
import {singleCleanupSql} from './mssql-single-cleanup.js';

const ident=value=>`[${value.replaceAll(']',']]')}]`;
const sqlOptions=(cfg,database)=>({server:cfg.server,port:cfg.instance?undefined:cfg.port,database,user:cfg.authMode==='sql'?cfg.username:undefined,password:cfg.authMode==='sql'?cfg.password:undefined,connectionTimeout:8000,requestTimeout:30000,options:{instanceName:cfg.instance||undefined,encrypt:cfg.encrypt,trustServerCertificate:cfg.trustServerCertificate,trustedConnection:cfg.authMode==='windows'}});

// Creates a new login only. A matching existing login is never altered or reused.
export async function provisionSingleMssqlIdentity(cfg,{companyId,tenantId},{driver,protectConnection}={}){
 const sql=driver||(await import('mssql')).default;
 const plan=buildSingleIdentityProvisionPlan({databaseName:cfg.database,companyId,tenantId});
 const login=plan.applicationLogin,password=`Ia!${randomBytes(24).toString('base64url')}9z`;
 const connection=buildMssqlConnectionString({...cfg,authMode:'sql',username:login,password});
 let result={applicationLogin:login,tenantRoutingEnabled:true,envLines:['INATTEND_TRUSTED_TENANT_ROUTING=1','INATTEND_SINGLE_SQL_IDENTITY=1',`INATTEND_SINGLE_SQL_COMPANIES=${JSON.stringify([plan.companyId])}`,`DATABASE_URL=${connection}`]};
 if(protectConnection)result=await protectConnection(result);
 const master=new sql.ConnectionPool(sqlOptions(cfg,'master'));
 let loginSid;
 try{
  await master.connect();
  const result=await master.request().query(`IF SUSER_ID(N'${login}') IS NOT NULL THROW 51000,'Application login already exists; choose another database name or inspect the existing login.',1; CREATE LOGIN ${ident(login)} WITH PASSWORD=N'${password}',CHECK_POLICY=ON,DEFAULT_DATABASE=${ident(cfg.database)}; SELECT CONVERT(varchar(256),SUSER_SID(N'${login}'),1) AS sid;`);
  loginSid=result.recordset?.[0]?.sid;
  if(typeof loginSid!=='string'||!/^0x[0-9a-f]+$/i.test(loginSid))throw new Error('Created login identity could not be verified.');
 }finally{await master.close().catch(()=>{})}
 const pool=new sql.ConnectionPool(sqlOptions(cfg,cfg.database));
 try{
  await pool.connect();
  const tx=new sql.Transaction(pool);await tx.begin();
  try{
   await new sql.Request(tx).query(`IF DATABASE_PRINCIPAL_ID(N'${login}') IS NOT NULL THROW 51000,'Application user already exists.',1; CREATE USER ${ident(login)} FOR LOGIN ${ident(login)};`);
   await new sql.Request(tx).input('tenant',plan.tenantId).input('company',plan.companyId).query(`
     EXECUTE AS USER=N'dbo';
     IF NOT EXISTS(SELECT 1 FROM dbo.inattend_tenants WHERE id=@tenant)
       INSERT INTO dbo.inattend_tenants(id,name,status,created_at) VALUES(@tenant,N'Primary Tenant',N'Active',CONVERT(nvarchar(30),SYSUTCDATETIME(),126)+N'Z');
     IF NOT EXISTS(SELECT 1 FROM dbo.inattend_company_tenants WHERE company_id=@company AND tenant_id=@tenant)
       INSERT INTO dbo.inattend_company_tenants(company_id,tenant_id,approved_by,approved_at) VALUES(@company,@tenant,N'setup-wizard',CONVERT(nvarchar(30),SYSUTCDATETIME(),126)+N'Z');
     REVERT;
   `);
   await new sql.Request(tx).query(singleCleanupSql(plan.tenantId));
   for(const entry of plan.grants){
    const [permission,qualified]=entry.split(':'),[schema,object]=qualified.split('.');
    await new sql.Request(tx).query(`IF OBJECT_ID(N'${qualified}') IS NOT NULL GRANT ${permission} ON OBJECT::${ident(schema)}.${ident(object)} TO ${ident(login)};`);
   }
   await tx.commit();
  }catch(error){await tx.rollback().catch(()=>{});throw error}
 }catch(error){
  await pool.close().catch(()=>{});
  const cleanup=new sql.ConnectionPool(sqlOptions(cfg,'master'));
  try{
   await cleanup.connect();
   await cleanup.request().query(`IF SUSER_ID(N'${login}') IS NOT NULL BEGIN IF SUSER_SID(N'${login}')<>CONVERT(varbinary(85),'${loginSid}',1) OR EXISTS(SELECT 1 FROM sys.dm_exec_sessions WHERE security_id=SUSER_SID(N'${login}')) THROW 51000,'Created login cleanup could not be verified.',1; DROP LOGIN ${ident(login)}; END`);
  }catch{throw new Error('Application identity setup failed and login cleanup could not be verified. Inspect the newly created login before retrying.',{cause:error})}
  finally{await cleanup.close().catch(()=>{})}
  throw error;
 }finally{await pool.close().catch(()=>{})}
 return result;
}
