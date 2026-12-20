import { EXCLUDED_RECURSIVE_OR_DENIED } from '../generate-mssql-rls-policy.mjs';

// REVIEW ONLY. Evidence must come from a metadata-visible, read-only catalog
// assessment. REVOKE removes direct schema grants, not inherited role grants.
export function buildRuntimeTableGrants(principal,coverage) {
 if(typeof principal!=='string'||!/^[A-Za-z0-9_.-]{1,128}$/.test(principal))throw new Error('Invalid runtime principal.');
 const names=coverage?.verifiedTables??[];
 if(!Array.isArray(names)||names.some(name=>typeof name!=='string'||!/^[A-Za-z0-9_]{1,128}$/.test(name)||
   (EXCLUDED_RECURSIVE_OR_DENIED.has(name)&&name!=='sessions'))||new Set(names.map(name=>name.toLowerCase())).size!==names.length)
  throw new Error('Invalid verified table inventory.');
 const run=`[${principal}]`;
 return [
  `REVOKE SELECT, INSERT, UPDATE ON SCHEMA::dbo FROM ${run};`,
  '-- Direct schema grants are revoked; inspect inherited grants separately.',
  ...names.map(name=>`GRANT SELECT, INSERT, UPDATE ON OBJECT::dbo.[${name}] TO ${run};`),
  ...(names.length?[]:['-- No verified tables: runtime table access is intentionally withheld.']),
 ];
}
