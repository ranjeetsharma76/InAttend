// Single-database routing foundation. Startup remains closed independently.
import {authorizedCompanyScope,createScopedTransaction} from './db-tenant-scope.js';
import {resolveTrustedTenant} from './db-trusted-tenant.js';
import {translateSqlForProvider} from './db-dialect.js';
import {singleOrgDiscoveryOperations as operations} from './mssql-single-org-discovery.js';
import {invalidateFlagsCache,loadMergedModuleFlags,toLegacyFeatures} from './modules/flags/flagsCache.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const rejected=()=>new Error('Single-organization SQL Server routing identity or configuration is invalid.');
const zero=x=>x===0||x===false;
const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])])):value;

export function createMssqlSingleOrgRouting({organizationId,entries,flagStorage},driver){
 if(!uuid.test(organizationId||'')||!Array.isArray(entries)||!entries.length||entries.length>1000||!driver?.ConnectionPool||!driver?.Transaction||!driver?.Request)throw rejected();
 if(flagStorage!==undefined&&flagStorage!=='organization_v1')throw rejected();
 const companies=new Map(),principals=new Set();let target,endpoint;
 for(const e of entries){
  if(!e||!uuid.test(e.companyId||'')||typeof e.serverName!=='string'||!e.serverName.trim()||typeof e.database!=='string'||!e.database.trim()||!Number.isSafeInteger(e.databaseId)||e.databaseId<=4)throw rejected();
  const id=e.companyId.toLowerCase(),binding=JSON.stringify([e.serverName.toLowerCase(),e.database.toLowerCase(),e.databaseId]);
  if(companies.has(id)||(target&&target!==binding))throw rejected();target=binding;
  for(const kind of ['runtime','bootstrap']){
   const c=e[kind];
   if(!c||typeof c.user!=='string'||!c.user.trim()||typeof c.password!=='string'||!c.password||typeof c.server!=='string'||!c.server||typeof c.database!=='string'||c.database.toLowerCase()!==e.database.toLowerCase()||c.options?.encrypt!==true||c.options?.trustServerCertificate!==false)throw rejected();
   const connection=JSON.stringify([c.server.toLowerCase(),c.port||1433,c.options?.instanceName||'']);
   if(endpoint&&endpoint!==connection)throw rejected();endpoint=connection;
   const login=c.user.toLowerCase();if(principals.has(login))throw rejected();principals.add(login);
  }
  companies.set(id,{...e,runtime:{...e.runtime,options:{...e.runtime.options}},bootstrap:{...e.bootstrap,options:{...e.bootstrap.options}}});
 }
 const tenant=organizationId.toLowerCase();
 const pools=new Map();let closed=false;
 const poolFor=(company,entry,kind)=>{
  if(closed)throw rejected();
  const key=`${company}:${kind}`;let pending=pools.get(key);
  if(!pending){
   const pool=new driver.ConnectionPool(entry[kind]);
   pending=pool.connect().then(()=>pool).catch(async error=>{if(pools.get(key)===pending)pools.delete(key);try{await pool.close()}catch{}throw error});
   pools.set(key,pending);
  }
  return pending;
 };
 async function run(identity,kind,work){
  const company=authorizedCompanyScope(identity).toLowerCase(),entry=companies.get(company);
  if(closed||!entry||!['runtime','bootstrap'].includes(kind)||typeof work!=='function')throw rejected();
  let verified=false;
   const execute=async(tx,sql,args=[])=>{
    if(!verified){
     const check=await new driver.Request(tx).query(`SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_NAME() database_name,DB_ID() database_id,ORIGINAL_LOGIN() login_name,USER_NAME() user_name,
      IS_ROLEMEMBER(N'db_owner') db_owner,IS_SRVROLEMEMBER(N'sysadmin') sysadmin,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CONTROL') db_control,HAS_PERMS_BY_NAME(N'dbo',N'SCHEMA',N'ALTER') schema_alter,HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE') create_table,
      HAS_PERMS_BY_NAME(N'dbo.users',N'OBJECT',N'SELECT') users_select,HAS_PERMS_BY_NAME(N'dbo.sessions',N'OBJECT',N'SELECT') sessions_select,HAS_PERMS_BY_NAME(N'dbo.role_assignments',N'OBJECT',N'SELECT') roles_select,HAS_PERMS_BY_NAME(N'dbo.sessions',N'OBJECT',N'INSERT') sessions_insert,
      (SELECT COUNT(DISTINCT c.object_id) FROM sys.columns c WHERE c.object_id IN (OBJECT_ID(N'dbo.users'),OBJECT_ID(N'dbo.sessions'),OBJECT_ID(N'dbo.role_assignments'))) inspected_objects,
      (SELECT COUNT(*) FROM sys.columns c JOIN sys.objects o ON o.object_id=c.object_id JOIN sys.schemas s ON s.schema_id=o.schema_id WHERE c.object_id IN (OBJECT_ID(N'dbo.users'),OBJECT_ID(N'dbo.sessions'),OBJECT_ID(N'dbo.role_assignments')) AND ISNULL(HAS_PERMS_BY_NAME(QUOTENAME(s.name)+N'.'+QUOTENAME(o.name),N'OBJECT',N'SELECT',c.name,N'COLUMN'),1)<>0) exposed_columns`);
     const rows=check.recordset||[],r=rows[0];
     if(rows.length!==1||!['server_name','database_name','login_name','user_name'].every(k=>typeof r[k]==='string'&&r[k])||r.server_name.toLowerCase()!==entry.serverName.toLowerCase()||r.database_name.toLowerCase()!==entry.database.toLowerCase()||Number(r.database_id)!==entry.databaseId||r.login_name.toLowerCase()!==entry[kind].user.toLowerCase()||r.user_name.toLowerCase()!==entry[kind].user.toLowerCase()||!['db_owner','sysadmin','db_control','schema_alter','create_table'].every(k=>zero(r[k]))||(kind==='bootstrap'&&(!['users_select','sessions_select','roles_select','sessions_insert','exposed_columns'].every(k=>zero(r[k]))||Number(r.inspected_objects)!==3)))throw rejected();
     verified=true;
    }
    const request=new driver.Request(tx);args.forEach((v,i)=>request.input(`p${i}`,v===undefined?null:v));
    let statement=sql;
    if(flagStorage==='organization_v1'&&/\btenant_module_flags\b/i.test(sql)&&sql!=='SELECT COUNT(*) AS n FROM dbo.tenant_module_flags'){
     if(!/^\s*(SELECT|INSERT|UPDATE)\b/i.test(sql)||/[;]|--|\/\*/.test(sql))throw rejected();
     statement=sql.replace(/\btenant_module_flags\b/gi,'inattend_single_org_module_flags');
    }
    return (await request.query(translateSqlForProvider('mssql',statement))).recordset||[];
   };
   const scoped=createScopedTransaction({provider:'mssql',driver,execute,resolveCompanyConnection:()=>entry[kind],mssqlPoolFor:()=>poolFor(company,entry,kind)});
   return await scoped(identity,work);
 }
 const validTenant=identity=>typeof identity?.tenant_id==='string'&&identity.tenant_id.toLowerCase()===tenant;
 return {
  provider:'mssql',trustedTenantRouting:true,configuredCompanyIds:()=>[...companies.keys()],
  verifyStartupBindings:async()=>{
   for(const company of companies.keys())for(const kind of ['runtime','bootstrap']){
    const identity={company_id:company,companies:[company],tenant_id:tenant};
    const resolved=await run(identity,kind,q=>resolveTrustedTenant(q,'mssql'));
    if(resolved.toLowerCase()!==tenant)throw rejected();
    if(flagStorage==='organization_v1'&&kind==='runtime'){
     const legacy=await run(identity,kind,q=>q('SELECT COUNT(*) AS n FROM dbo.tenant_module_flags'));
     if(legacy.length!==1||legacy[0].n!==0)throw new Error('Single-organization flag migration requires empty legacy flags or a reviewed reconciliation.');
     const settings=await run(identity,kind,q=>q('SELECT data FROM dbo.company_settings WHERE company_id=?',[company]));
     if(settings.length>1)throw new Error('Single-organization flag migration requires reviewed legacy settings.');
     if(settings.length){
      let parsed;try{parsed=JSON.parse(settings[0].data)}catch{throw new Error('Single-organization flag migration requires reviewed legacy settings.')}
      if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('Single-organization flag migration requires reviewed legacy settings.');
      if(Object.hasOwn(parsed,'features')){
       const matches=await run(identity,kind,async q=>{
        const rows=await q('SELECT COUNT(*) AS n FROM inattend_single_org_module_flags WHERE tenant_id=? AND (company_id IS NULL OR company_id=?)',[tenant,company]);
        if(rows.length!==1||!Number.isSafeInteger(rows[0].n)||rows[0].n<1)return false;
        invalidateFlagsCache(tenant,company);
        try{const f=toLegacyFeatures(await loadMergedModuleFlags(q,tenant,company));return JSON.stringify(stable(parsed.features))===JSON.stringify(stable({leave:f.leave,payrollMode:f.payrollMode,setupMode:f.setupMode,modules:f.modules}))}
        finally{invalidateFlagsCache(tenant,company)}
       });
       if(!matches)throw new Error('Single-organization flag migration requires reviewed legacy settings.');
      }
     }
    }
   }
   return {companies:companies.size,identities:companies.size*2};
  },
  startupQuery:(company,operation)=>{
   if(!companies.has(String(company).toLowerCase())||!['health','schema','runtimeIdentity'].includes(operation))throw rejected();
   const sql={health:'SELECT 1 AS ok',schema:'SELECT version,name FROM schema_migrations',runtimeIdentity:"SELECT IS_ROLEMEMBER(N'db_owner') AS db_owner, IS_SRVROLEMEMBER(N'sysadmin') AS sysadmin, HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CONTROL') AS database_control"}[operation];
   return run({company_id:company,companies:[company],tenant_id:tenant},'runtime',q=>q(sql));
  },
  bootstrapSetupState:company=>{
   if(!companies.has(String(company).toLowerCase()))throw rejected();
   return run({company_id:company,companies:[company],tenant_id:tenant},'bootstrap',q=>q('EXEC dbo.inattend_bootstrap_setup_state'));
  },
  resolveTrustedCompanyTenant:async identity=>{const resolved=await run(identity,'runtime',q=>resolveTrustedTenant(q,'mssql'));if(resolved.toLowerCase()!==tenant)throw rejected();return resolved},
  scopedTransaction:(identity,work)=>{if(!validTenant(identity))throw rejected();return run(identity,'runtime',work)},
  scopedDiscoveryTransaction:(identity,work,operation)=>{
   if(!Object.hasOwn(operations,operation)||!validTenant(identity)||typeof work!=='function')throw rejected();
   return run(identity,'bootstrap',q=>work((_sql,args)=>{
    if(!Array.isArray(args)||args.length!==operations[operation]||String(args.at(-1)).toLowerCase()!==identity.company_id.toLowerCase())throw rejected();
    return q(`EXEC dbo.inattend_company_discover_${operation} ${args.map(()=>'?').join(',')}`,args);
   }));
  },
  close:async()=>{
   if(closed)return;closed=true;
   const opened=await Promise.allSettled([...pools.values()]);pools.clear();
   const results=await Promise.allSettled(opened.filter(x=>x.status==='fulfilled').map(x=>x.value.close()));
   if(results.some(x=>x.status==='rejected'))throw new Error('Single-organization SQL Server pools did not close cleanly.');
  }
 };
}
