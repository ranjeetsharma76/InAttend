// Staged integration; the entry-point production gate remains independently closed.
import {createMssqlSingleOrgRouting} from './mssql-single-org-routing.js';
import {assessSingleOrgStartup} from './mssql-single-org-startup-evidence.js';
import {assertMssqlRuntimeIdentity} from './db-runtime-security.js';
import {verifySchema} from './db-schema-mode.js';
import {readMssqlStartupState} from './mssql-startup-state.js';

export async function prepareSingleOrgApplication({configuration,driver,auditTransaction,expected,migrations}){
 if(!configuration||!expected||typeof configuration.organizationId!=='string'||typeof expected.organizationId!=='string'||configuration.organizationId.toLowerCase()!==expected.organizationId.toLowerCase()||!Array.isArray(configuration.entries)||!configuration.entries.length||!Array.isArray(migrations)||configuration.entries.some(e=>!e||typeof e.serverName!=='string'||typeof e.database!=='string'||typeof expected.server!=='string'||typeof expected.database!=='string'||e.serverName.toLowerCase()!==expected.server.toLowerCase()||e.database.toLowerCase()!==expected.database.toLowerCase()||e.databaseId!==expected.databaseId))throw new Error('Invalid single-organization startup configuration.');
 const ids=configuration.entries.map(e=>e.companyId);
 if(typeof configuration.setupCompanyId!=='string'||!ids.some(id=>typeof id==='string'&&id.toLowerCase()===configuration.setupCompanyId.toLowerCase()))throw new Error('Single-organization setup-state identity is not configured.');
 const evidence=await assessSingleOrgStartup({auditTransaction,expected,companyIds:ids});
 if(!evidence.checks.organizationEvidence||!evidence.checks.routingInventoryMatches)throw new Error('Single-organization startup inventory verification failed.');
 const routing=createMssqlSingleOrgRouting(configuration,driver),company=ids.find(id=>id.toLowerCase()===configuration.setupCompanyId.toLowerCase());
 try{
 const bindings=await routing.verifyStartupBindings();
 const statements=new Map([
  ['SELECT 1 AS ok','health'],['SELECT version,name FROM schema_migrations','schema'],
  ["SELECT IS_ROLEMEMBER(N'db_owner') AS db_owner, IS_SRVROLEMEMBER(N'sysadmin') AS sysadmin, HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CONTROL') AS database_control",'runtimeIdentity']
 ]);
 const db={...routing,bootstrapIsSeparate:true,
  query:(sql,args=[])=>{if(!Array.isArray(args)||args.length||!statements.has(sql))throw new Error('Unscoped SQL is not available in single-organization mode.');return routing.startupQuery(company,statements.get(sql))},
  bootstrapSetupState:()=>routing.bootstrapSetupState(company),
  bootstrapQuery:async()=>{throw new Error('Unscoped bootstrap discovery is not available.')},
  transaction:async()=>{throw new Error('Unscoped SQL transactions are not available.')},close:()=>routing.close()
 };
 await assertMssqlRuntimeIdentity(db.query);
 db.schemaVersion=await verifySchema(db.query,migrations);
 const setupState=await readMssqlStartupState(db,{production:true,setupKey:''});
 if(setupState.setupRequired||setupState.setupRecoveryRequired||!setupState.activeSystemAdminCount)throw new Error('Single-organization startup requires a configured installation and an active system administrator.');
 return {db,evidence,setupState,bindings};
 }catch(error){await routing.close();throw error}
}
