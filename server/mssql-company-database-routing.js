import {authorizedCompanyScope,createScopedTransaction} from './db-tenant-scope.js';
import {resolveTrustedTenant} from './db-trusted-tenant.js';
import {translateSqlForProvider} from './db-dialect.js';

// Infrastructure foundation only: not wired into production startup.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const operations=Object.freeze({login:2,session:3,logout:2,roleCompanies:2});
const rejected=()=>new Error('SQL Server company routing configuration or identity is invalid.');

export function createMssqlCompanyDatabaseRouting(entries,driver) {
  if(!Array.isArray(entries)||!entries.length||entries.length>1000||!driver?.ConnectionPool||!driver?.Request||!driver?.Transaction)throw rejected();
  const companies=new Map(),targets=new Set(),logins=new Set();
  for(const e of entries){
    if(!e||typeof e.companyId!=='string'||!uuid.test(e.companyId)||typeof e.serverName!=='string'||!e.serverName.trim()||
       typeof e.database!=='string'||!e.database.trim()||!Number.isSafeInteger(e.databaseId)||e.databaseId<=4)throw rejected();
    const id=e.companyId.toLowerCase(),target=JSON.stringify([e.serverName.toLowerCase(),e.database.toLowerCase()]);
    if(companies.has(id)||targets.has(target))throw rejected();
    for(const kind of ['runtime','bootstrap']){
      const c=e[kind],login=c?.user;
      if(!c||typeof login!=='string'||!login.trim()||typeof c.password!=='string'||!c.password||
         typeof c.server!=='string'||!c.server||typeof c.database!=='string'||c.database.toLowerCase()!==e.database.toLowerCase()||
         c.options?.encrypt!==true||c.options?.trustServerCertificate!==false)throw rejected();
      const principal=JSON.stringify([e.serverName.toLowerCase(),login.toLowerCase()]);
      if(logins.has(principal))throw rejected();logins.add(principal);
    }
    companies.set(id,{...e,runtime:{...e.runtime,options:{...e.runtime.options}},bootstrap:{...e.bootstrap,options:{...e.bootstrap.options}}});targets.add(target);
  }

  async function run(identity,kind,work){
    const company=authorizedCompanyScope(identity).toLowerCase(),entry=companies.get(company);
    if(!entry||!['runtime','bootstrap'].includes(kind)||typeof work!=='function')throw rejected();
    const pool=new driver.ConnectionPool(entry[kind]);
    try{
      await pool.connect();let verified=false;
      const execute=async(tx,sql,args=[])=>{
        if(!verified){
          const check=await new driver.Request(tx).query(`SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name, DB_NAME() database_name, DB_ID() database_id, ORIGINAL_LOGIN() login_name, company_id,
            IS_ROLEMEMBER(N'db_owner') db_owner, IS_SRVROLEMEMBER(N'sysadmin') sysadmin, HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CONTROL') db_control,
            HAS_PERMS_BY_NAME(N'dbo',N'SCHEMA',N'ALTER') schema_alter,
            HAS_PERMS_BY_NAME(N'dbo.users',N'OBJECT',N'SELECT') users_select, HAS_PERMS_BY_NAME(N'dbo.sessions',N'OBJECT',N'SELECT') sessions_select,
            HAS_PERMS_BY_NAME(N'dbo.role_assignments',N'OBJECT',N'SELECT') roles_select,
            HAS_PERMS_BY_NAME(N'dbo.users',N'OBJECT',N'SELECT',N'password_hash',N'COLUMN') password_select,
            HAS_PERMS_BY_NAME(N'dbo.sessions',N'OBJECT',N'SELECT',N'token_hash',N'COLUMN') token_select,
            (SELECT COUNT(DISTINCT c.object_id) FROM sys.columns c WHERE c.object_id IN (OBJECT_ID(N'dbo.users'),OBJECT_ID(N'dbo.sessions'),OBJECT_ID(N'dbo.role_assignments'))) inspected_objects,
            (SELECT COUNT(*) FROM sys.columns c JOIN sys.objects o ON o.object_id=c.object_id JOIN sys.schemas s ON s.schema_id=o.schema_id
              WHERE c.object_id IN (OBJECT_ID(N'dbo.users'),OBJECT_ID(N'dbo.sessions'),OBJECT_ID(N'dbo.role_assignments'))
              AND ISNULL(HAS_PERMS_BY_NAME(QUOTENAME(s.name)+N'.'+QUOTENAME(o.name),N'OBJECT',N'SELECT',c.name,N'COLUMN'),1)<>0) exposed_columns,
            HAS_PERMS_BY_NAME(N'dbo.sessions',N'OBJECT',N'INSERT') sessions_insert,
            HAS_PERMS_BY_NAME(N'dbo.inattend_database_identity',N'OBJECT',N'INSERT') marker_insert,
            HAS_PERMS_BY_NAME(N'dbo.inattend_database_identity',N'OBJECT',N'UPDATE') marker_update,
            HAS_PERMS_BY_NAME(N'dbo.inattend_database_identity',N'OBJECT',N'DELETE') marker_delete,
            HAS_PERMS_BY_NAME(N'dbo.inattend_database_identity',N'OBJECT',N'ALTER') marker_alter FROM dbo.inattend_database_identity`);
          const rows=check.recordset||[],r=rows[0],zero=x=>x===0||x===false;
          if(rows.length!==1||!['server_name','database_name','login_name','company_id'].every(k=>typeof r[k]==='string'&&r[k].length>0)||
             r.server_name.toLowerCase()!==entry.serverName.toLowerCase()||r.database_name.toLowerCase()!==entry.database.toLowerCase()||
             Number(r.database_id)!==entry.databaseId||r.login_name.toLowerCase()!==entry[kind].user.toLowerCase()||r.company_id.toLowerCase()!==company||
             !['db_owner','sysadmin','db_control','schema_alter','marker_insert','marker_update','marker_delete','marker_alter'].every(k=>zero(r[k]))||
             (kind==='bootstrap'&&(!['users_select','sessions_select','roles_select','password_select','token_select','sessions_insert','exposed_columns'].every(k=>zero(r[k]))||Number(r.inspected_objects)!==3)))throw rejected();
          verified=true;
        }
        const request=new driver.Request(tx);args.forEach((v,i)=>request.input(`p${i}`,v===undefined?null:v));
        return (await request.query(translateSqlForProvider('mssql',sql))).recordset||[];
      };
      const scoped=createScopedTransaction({provider:'mssql',driver,execute,resolveCompanyConnection:()=>entry[kind],mssqlPoolFor:async()=>pool});
      return await scoped(identity,q=>work(q));
    } finally{await pool.close()}
  }
  return {
    provider:'mssql',trustedTenantRouting:true,configuredCompanyIds:()=>[...companies.keys()],
    resolveTrustedCompanyTenant:identity=>run(identity,'runtime',q=>resolveTrustedTenant(q,'mssql')),
    scopedTransaction:(identity,work)=>{
      if(typeof identity?.tenant_id!=='string')throw rejected();
      return run(identity,'runtime',work);
    },
    scopedDiscoveryTransaction:(identity,work,operation)=>{
      if(!Object.hasOwn(operations,operation))throw new Error('Company discovery operation is not verified.');
      if(typeof identity?.tenant_id!=='string'||!uuid.test(identity.tenant_id))throw rejected();
      return run(identity,'bootstrap',q=>work((_sql,args)=>{
        if(!Array.isArray(args)||args.length!==operations[operation]||String(args.at(-1)).toLowerCase()!==identity.company_id.toLowerCase())throw rejected();
        return q(`EXEC dbo.inattend_company_discover_${operation} ${args.map(()=>'?').join(',')}`,args);
      }));
    },
    verifyCompanyMembership:identity=>{
      if(typeof identity?.tenant_id!=='string'||!uuid.test(identity.tenant_id))throw rejected();
      return run(identity,'runtime',async q=>{
      const rows=await q('SELECT status FROM users WHERE id=? AND company_id=?',[identity.id,identity.company_id]);
      return rows.length===1&&rows[0].status==='Active';
      });
    },
  };
}
