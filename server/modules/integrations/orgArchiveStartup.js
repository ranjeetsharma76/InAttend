import {createWindowsOrgSecretStore} from './windowsOrgSecretStore.js';
import {createOrgArchiveSqlIdentity} from './orgArchiveSqlIdentity.js';
import {resolveOrgArchiveCredentialsFromStore} from './orgArchiveCredentials.js';

const failed=()=>new Error('Invalid organization archive startup configuration.');
const low=x=>typeof x==='string'?x.toLowerCase():'';

// Call only after the independent SQL Server production evidence gate succeeds.
export async function configureOrgArchiveStartup({db,configuration,audit,archive,driver,storeFactory=createWindowsOrgSecretStore}){
 if(!db||!configuration||!Array.isArray(configuration.entries)||!configuration.entries.length||!archive||typeof archive.directory!=='string'||!Array.isArray(archive.entries)||!archive.entries.length||!audit?.user)throw failed();
 const companies=new Set(configuration.entries.map(x=>low(x.companyId)));
 const forbidden=new Set([low(audit.user),...configuration.entries.flatMap(x=>[low(x.runtime?.user),low(x.bootstrap?.user)])]);
 const base=configuration.entries[0],baseConnection=base?.runtime;
 for(const e of archive.entries){
  const c=e?.connection;
  if(!companies.has(low(e?.companyId))||low(e.tenantId)!==low(configuration.organizationId)||low(e.serverName)!==low(base.serverName)||low(e.database)!==low(base.database)||e.databaseId!==base.databaseId||!c||!low(c.user)||forbidden.has(low(c.user))||low(c.server)!==low(baseConnection?.server)||(c.port||1433)!==(baseConnection.port||1433)||(c.options?.instanceName||'')!==(baseConnection.options?.instanceName||''))throw failed();
 }
 const store=storeFactory({directory:archive.directory});
 const entries=await resolveOrgArchiveCredentialsFromStore(archive.entries,store);
 db.orgArchiveIdentity=createOrgArchiveSqlIdentity({entries,driver});
 db.personMappingIdentity=createOrgArchiveSqlIdentity({entries,driver,operation:'mapping'});
 return db;
}
