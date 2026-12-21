// Test-only adapter. It is never used by application startup or production routing.
import mssql from 'mssql';
import {createScopedTransaction} from '../../server/db-tenant-scope.js';
import {translateSqlForProvider} from '../../server/db-dialect.js';
import {createCompanyDatabaseRouter} from './mssql-company-database-routing.mjs';
import {config} from './mssql-company-app-fixture.mjs';
import {createMssqlCompanyDatabaseRouting} from '../../server/mssql-company-database-routing.js';

export function createDisposableCompanyAppAdapter(fixtures,companies) {
  const routes=Object.fromEntries(['runtime','bootstrap'].map(key=>[key,createCompanyDatabaseRouter(fixtures.map((f,i)=>({companyId:companies[i].companyId,server:f.intent.server,database:f.intent.names.database,login:f.intent.names[key]})),async entry=>{
    const fixture=fixtures.find(f=>f.intent.names.database===entry.database);
    if(!fixture)throw new Error('Unknown disposable database.');
    const pool=await new mssql.ConnectionPool(config(fixture,key)).connect();
    return {pool,query:async sql=>(await pool.request().query(sql)).recordset||[],close:()=>pool.close()};
  })]));
  const usage={runtime:0,bootstrap:0};
  const run=(identity,fn,key='runtime')=>routes[key](identity,async connection=>{
    usage[key]++;
    const execute=async(tx,sql,args=[])=>{
      const request=new mssql.Request(tx);args.forEach((x,i)=>request.input(`p${i}`,x===undefined?null:x));
      try{return (await request.query(translateSqlForProvider('mssql',sql))).recordset||[]}
      catch(error){
        const permission=String(error.message||'').match(/permission was denied on the object '([A-Za-z0-9_]+)'/i);
        if(permission)console.error(`Disposable fixture missing SQL object permission: ${permission[1]}`);
        throw error;
      }
    };
    const scoped=createScopedTransaction({provider:'mssql',driver:mssql,execute,resolveCompanyConnection:()=>identity.company_id,mssqlPoolFor:async()=>connection.pool});
    return scoped(identity,fn);
  });
  // This owned local fixture uses a self-signed SQL Server certificate. Only this
  // test driver trusts it; the production routing core rejects that configuration.
  const fixtureDriver={...mssql,ConnectionPool:class extends mssql.ConnectionPool{constructor(c){super({...c,options:{...c.options,trustServerCertificate:true}})}}};
  const securedConfig=(f,key)=>{const c=config(f,key);return {...c,options:{...c.options,trustServerCertificate:false}}};
  const routing=createMssqlCompanyDatabaseRouting(fixtures.map((f,i)=>({companyId:companies[i].companyId,serverName:f.intent.server,database:f.intent.names.database,databaseId:f.observed.databaseId,runtime:securedConfig(f,'runtime'),bootstrap:securedConfig(f,'bootstrap')})),fixtureDriver);
  return {
    ...routing,
    fixtureUsage:usage,
    query:async()=>{throw new Error('Shared database queries are not available in this test adapter.')},
    bootstrapQuery:async()=>{throw new Error('Shared bootstrap queries are not available in this test adapter.')},
    resolveTrustedCompanyTenant:identity=>{usage.runtime++;return routing.resolveTrustedCompanyTenant(identity)},
    scopedDiscoveryTransaction:(identity,fn,operation)=>{usage.bootstrap++;return routing.scopedDiscoveryTransaction(identity,fn,operation)},
    fixtureBootstrapTransaction:(identity,fn)=>run(identity,fn,'bootstrap'),
    verifyCompanyMembership:identity=>routing.verifyCompanyMembership(identity),
    scopedTransaction:(identity,fn)=>{
      if(typeof identity.tenant_id!=='string')throw new Error('Verified tenant identity is required.');
      usage.runtime++;return routing.scopedTransaction(identity,fn);
    },
  };
}
