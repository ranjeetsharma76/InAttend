// Startup evidence only; it never opens a connection or authorizes production.
import {inspectSingleOrganization,evaluateSingleOrganizationGate} from './mssql-single-org-evidence.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function assessSingleOrgStartup({auditTransaction,expected,companyIds}){
 if(typeof auditTransaction!=='function'||!Array.isArray(companyIds)||!companyIds.length||companyIds.length>1000||companyIds.some(x=>typeof x!=='string'||!uuid.test(x))||new Set(companyIds.map(x=>x.toLowerCase())).size!==companyIds.length)throw new Error('Invalid single-organization startup inventory.');
 const found=await inspectSingleOrganization({expected,auditTransaction:fn=>auditTransaction(async q=>{
  const evidence=await fn(q),rows=await q('SELECT id FROM dbo.companies');
  return {evidence,rows};
 })});
 const actual=Array.isArray(found.rows)?found.rows.map(x=>typeof x?.id==='string'?x.id.toLowerCase():''):[];
 const configured=companyIds.map(x=>x.toLowerCase());
 const inventoryMatches=actual.length===configured.length&&new Set(actual).size===actual.length&&actual.every(x=>uuid.test(x)&&configured.includes(x));
 const gate=evaluateSingleOrganizationGate(found.evidence);
 return {ok:false,checks:{...gate.checks,routingInventoryMatches:inventoryMatches},reason:gate.reason};
}
