import {readFileSync} from 'node:fs';

// The paired SQL files are the single source used by the application and operators.
export function guardBatches(provider,version=69){
 if(!['postgres','mssql'].includes(provider))return [];
 if(![69,70,71].includes(version))throw new Error('Unknown protected-source migration.');
 const name=version===69?'0069_roster_sealed_guards.sql':version===70?'0070_sealed_source_guards.sql':'0071_trusted_company_principals.sql';
 const url=new URL(`../../../migrations/${provider}/${name}`,import.meta.url);
 const sql=readFileSync(url,'utf8');
 return sql.split(provider==='mssql'?/^\s*GO\s*$/im:/^-- @batch\s*$/m).map(s=>s.trim()).filter(Boolean);
}
export const crossEngineGuardsMigration={version:69,name:'roster_sealed_cross_engine_guards',statements:[],run:async(q,provider)=>{for(const sql of guardBatches(provider))await q(sql)}};
export const crossEngineSourceMigration={version:70,name:'sealed_source_cross_engine_guards',statements:[],run:async(q,provider)=>{for(const sql of guardBatches(provider,70))await q(sql)}};
export const trustedCompanyPrincipalsMigration={version:71,name:'trusted_company_principals_foundation',statements:[],run:async(q,provider)=>{for(const sql of guardBatches(provider,71))await q(sql)}};
