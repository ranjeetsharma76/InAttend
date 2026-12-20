import {authorizedCompanyScope} from '../../db-tenant-scope.js';
import {loadCompanyBrandingMap,normalizeBranding} from './tenantBranding.js';

// The authorized list is resolved from server-side role grants before this runs.
// Use one company-scoped transaction at a time, including its branding read.
export async function loadAuthorizedCompanies(db,user){
 authorizedCompanyScope(user);
 const result=[];
 for(const company of [...new Set(user.companies)]){
  const identity={company_id:company,companies:user.companies,...(user.tenant_id?{tenant_id:user.tenant_id}:{})};
  const row=await db.scopedTransaction(identity,async q=>{
   const companies=await q('SELECT id,name FROM companies WHERE id=?',[company]);
   if(!companies.length)return null;
   const branding=await loadCompanyBrandingMap(q,[company]);
   return {...companies[0],branding:branding.get(company)||normalizeBranding({})};
  });
  if(row)result.push(row);
 }
 return result.sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
}
