// Experimental fixture-only procedures, not production migrations.
import {companyDiscoveryCandidates} from '../../server/mssql-company-discovery-candidates.js';

export function fixtureDiscoveryManifest(){
  return Object.fromEntries(Object.entries(companyDiscoveryCandidates()).map(([name,value])=>[name,value.sha256]));
}
export async function provisionFixtureDiscovery(q,principal){
  for(const [name,{sql}] of Object.entries(companyDiscoveryCandidates())){
    await q(`EXEC(N'${sql.replaceAll("'","''")}')`);
    await q(`GRANT EXECUTE ON dbo.${name} TO [${principal}]`);
  }
}

export function fixtureDiscoverySql(operation,args){
  const candidates=companyDiscoveryCandidates(),expected=operation==='session'?3:2;
  if(!Object.hasOwn(candidates,`inattend_company_discover_${operation}`)||!Array.isArray(args)||args.length!==expected)throw new Error('Unsupported fixture discovery operation.');
  return `EXEC dbo.inattend_company_discover_${operation} ${args.map(()=>'?').join(',')}`;
}
