import {authorizedCompanyScope} from './db-tenant-scope.js';
import {parseCompanyConnectionConfig} from '../shared/companyConnectionConfig.js';

// Optional routing foundation. Distinct logins are necessary but not sufficient:
// deployment must independently enforce and verify RLS and principal grants.
export function createCompanyConnectionResolver({provider,baseUrl,raw,parseMssql}){
 if(!raw)return null;
 let mapping;
 try{mapping=parseCompanyConnectionConfig(raw)}catch{throw new Error('Company database connection configuration is invalid.')}
 if(!mapping||Array.isArray(mapping)||typeof mapping!=='object')throw new Error('Company database connection configuration is invalid.');
 if(!['postgres','mssql'].includes(provider))throw new Error('Company database connections require PostgreSQL or SQL Server.');
 const entries=Object.entries(mapping);
 if(!entries.length||entries.length>1000)throw new Error('Company database connection configuration is invalid.');
 function inspect(value){
  try{
   if(typeof value!=='string'||!value.trim())throw Error();
   if(provider==='postgres'){
    const u=new URL(value);if(!['postgres:','postgresql:'].includes(u.protocol)||!u.username||!u.password||!u.pathname||u.pathname==='/')throw Error();
    return {target:`${u.hostname.toLowerCase()}:${u.port||'5432'}${u.pathname}?${u.searchParams.toString()}`,principal:decodeURIComponent(u.username).toLowerCase()};
   }
   const x=parseMssql(value);if(!x.server||!x.database||!x.user||!x.password)throw Error();
   return {target:JSON.stringify([x.server.toLowerCase(),x.port||1433,x.database.toLowerCase(),x.options?.instanceName||'',x.options?.encrypt??null,x.options?.trustServerCertificate??null]),principal:String(x.user).toLowerCase()};
  }catch{throw new Error('Company database connection configuration is invalid.')}
 }
 const base=inspect(baseUrl),principals=new Set([base.principal]),connections=new Map();
 for(const [id,url] of entries){
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))throw new Error('Company database connection configuration is invalid.');
  const parsed=inspect(url),key=id.toLowerCase();
  if(parsed.target!==base.target||principals.has(parsed.principal)||connections.has(key))throw new Error('Company database connections must use the same database and distinct logins.');
  principals.add(parsed.principal);connections.set(key,url);
 }
 const resolve=identity=>{
  const company=authorizedCompanyScope(identity).toLowerCase(),url=connections.get(company);
  if(!url)throw Object.assign(new Error('No scoped database identity is configured for this company.'),{status:503});
  return url;
 };
 // IDs are trusted server configuration; credentials never leave the resolver.
 resolve.companyIds=()=>[...connections.keys()];
 return resolve;
}
