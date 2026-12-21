// Startup assembly remains behind both the entry-point and evidence gates.
import mssql from 'mssql';
import {createSingleOrgAudit} from './mssql-single-org-audit.js';
import {prepareSingleOrgApplication} from './mssql-single-org-app-database.js';
import {migrations} from './database.js';
import {resolveSingleOrgCredentials} from './mssql-single-org-credentials.js';
import {configureOrgArchiveStartup} from './modules/integrations/orgArchiveStartup.js';

export async function openSingleOrgRuntime({env=process.env,driver=mssql}={}) {
 let options;
 try{if(typeof env.INATTEND_SINGLE_ORG_CONFIG!=='string'||env.INATTEND_SINGLE_ORG_CONFIG.length>1048576)throw new Error();options=JSON.parse(env.INATTEND_SINGLE_ORG_CONFIG)}catch{throw new Error('Invalid single-organization startup configuration.')}
 if(env.NODE_ENV==='production')options=resolveSingleOrgCredentials(options,env);
 const {configuration,expected,audit:credentials}=options||{};
 const entries=configuration?.entries;
 if(!Array.isArray(entries)||!entries.length||!credentials||typeof credentials.user!=='string'||entries.some(e=>!e?.runtime||!e?.bootstrap||typeof e.runtime.user!=='string'||typeof e.bootstrap.user!=='string'||[e.runtime.user,e.bootstrap.user].some(u=>u.toLowerCase()===credentials.user.toLowerCase())||[e.runtime,e.bootstrap].some(c=>typeof c.server!=='string'||typeof credentials.server!=='string'||c.server.toLowerCase()!==credentials.server.toLowerCase()||(c.port||1433)!==(credentials.port||1433)||(c.options?.instanceName||'')!==(credentials.options?.instanceName||''))))throw new Error('Invalid single-organization startup configuration.');
 const audit=createSingleOrgAudit({driver,config:credentials,expected});let prepared;
 try{
  prepared=await prepareSingleOrgApplication({configuration,expected,driver,auditTransaction:audit.auditTransaction,migrations});
  if(prepared.evidence.ok!==true)throw new Error('SQL Server single-organization startup remains closed pending production verification.');
  if(options.orgArchive)await configureOrgArchiveStartup({db:prepared.db,configuration,audit:credentials,archive:options.orgArchive,driver});
  return prepared.db;
 }catch(error){if(prepared)await prepared.db.close();throw error}
 finally{await audit.close()}
}
