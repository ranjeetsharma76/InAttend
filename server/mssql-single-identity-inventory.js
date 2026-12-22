import {createSingleIdentityCompanyResolver} from './mssql-single-identity-routing.js';

// Discover only companies with active membership in the anchored organization.
// Build a complete candidate set before replacing the live inventory.
export function createSingleIdentityInventoryRefresh({queryCompanies,resolveCandidateTenant,resolveAnchorTenant,replace,connection,anchorCompany,ttlMs=30000}){
 let inFlight,last=0;
 return async({force=false}={})=>{
  if(inFlight)return inFlight;
  if(!force&&Date.now()-last<ttlMs)return;
  inFlight=(async()=>{
   const rows=await queryCompanies();
   if(!Array.isArray(rows)||!rows.length||rows.length>1000)throw new Error('Single-identity company inventory is unavailable or too large.');
   const ids=rows.map(row=>row?.id),resolver=createSingleIdentityCompanyResolver({connection,companyIds:ids});
   const tenant=await resolveAnchorTenant();
   if(typeof tenant!=='string')throw new Error('Single-identity organization anchor is unavailable.');
   const eligible=[];
   for(const company of resolver.companyIds()){
    const candidate=await resolveCandidateTenant(company,resolver);
    if(candidate&&candidate.toLowerCase()===tenant.toLowerCase())eligible.push(company);
   }
   if(!eligible.includes(String(anchorCompany).toLowerCase()))throw new Error('Single-identity organization anchor is not an active company.');
   replace(eligible);last=Date.now();
  })();
  try{await inFlight}finally{inFlight=null}
 };
}
