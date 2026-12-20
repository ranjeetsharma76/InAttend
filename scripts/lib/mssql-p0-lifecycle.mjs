// Lifecycle coordinator. The adapter is responsible for enforcing server-side
// guards on the same physical control connection as each mutating operation.
// This module does not itself provide a SQL Server provisioning adapter.
import {assertFixtureIdentity,assertFixtureNames,assertFixtureTeardown,assertP0Preflight} from './mssql-p0-harness.mjs';

export async function runP0Lifecycle({adapter,names,expectedServer,minFreeBytes,exercise}){
 assertFixtureNames(names);
 if(!adapter||typeof exercise!=='function')throw new Error('A guarded adapter and fixture exercise are required.');
 let control,identity,ownershipEvidence,report,result,failure,cleanupFailure,creationAttempted=false;
 try{
  control=await adapter.openControl();
  const facts=await control.preflight(names);
  assertP0Preflight(facts,{expectedServer,minFreeBytes});
  // createGuarded must recheck all preconditions in the creation batch itself.
  creationAttempted=true;
  const receipt=await control.createGuarded(names);
  if(!receipt||receipt.server!==expectedServer||receipt.names?.database!==names.database||
     ['migration','bootstrap','runtime'].some(key=>receipt.names?.[key]!==names[key]))throw new Error('Created fixture receipt does not match the requested identity.');
  identity=receipt;
  ownershipEvidence=await control.observeIdentity(identity);
  assertFixtureIdentity(identity,ownershipEvidence);
  result=await exercise({identity,adapter});
 }catch(error){failure=error}
 finally{
  if(identity&&control){
   try{
    // Re-observe immediately before cleanup; do not drop on mismatched evidence.
    ownershipEvidence=await control.observeIdentity(identity);
    assertFixtureIdentity(identity,ownershipEvidence);
    report=await control.dropGuarded(identity,ownershipEvidence);
    assertFixtureTeardown(identity,report);
   }catch(error){cleanupFailure=error}
  }
  if(control)try{await control.close()}catch(error){cleanupFailure??=error}
 }
 if(cleanupFailure)throw new AggregateError([...(failure?[failure]:[]),cleanupFailure],'Fixture cleanup was not verified; inspect the owned fixture before further action.');
 if(creationAttempted&&!identity)throw new AggregateError(failure?[failure]:[],'Fixture creation outcome is uncertain; do not delete resources without verified ownership.');
 if(failure)throw failure;
 return {result,cleanup:'0 leftovers'};
}
