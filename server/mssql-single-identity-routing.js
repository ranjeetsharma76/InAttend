import {authorizedCompanyScope} from './db-tenant-scope.js';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Staged routing foundation for one SQL login. Membership is enforced by the
// application; a shared SQL login alone is not a company-isolation boundary.
// The explicit startup option is not currently enabled by the installer.
export function createSingleIdentityCompanyResolver({connection,companyIds}){
 if(!(typeof connection==='string'&&connection.trim())&&(!connection||typeof connection!=='object'||Array.isArray(connection)))throw new Error('Invalid single-identity company configuration.');
 if(!Array.isArray(companyIds)||!companyIds.length||companyIds.length>1000||companyIds.some(id=>typeof id!=='string'||!uuid.test(id)))throw new Error('Invalid single-identity company configuration.');
 let ids=companyIds.map(id=>id.toLowerCase()),allowed=new Set(ids);
 if(allowed.size!==ids.length)throw new Error('Invalid single-identity company configuration.');
 const resolve=identity=>{
  const company=authorizedCompanyScope(identity).toLowerCase();
  if(!allowed.has(company))throw Object.assign(new Error('Company is not configured for this application.'),{status:503});
  return connection;
 };
 resolve.companyIds=()=>[...ids];
 resolve.replaceCompanyIds=next=>{
  const checked=createSingleIdentityCompanyResolver({connection,companyIds:next});
  ids=checked.companyIds();allowed=new Set(ids);
 };
 return resolve;
}
