// Adapter callbacks must use verified local SQL Server connections. Cleanup
// must execute the supplied guarded batch and bind every supplied parameter.
import {randomBytes} from 'node:crypto';
import {newP0Intent,writeP0Intent,assertPartialP0Identity} from './mssql-p0-intent.mjs';
import {buildP0ProvisionSql} from './mssql-p0-provision.mjs';
import {assertP0IntentCleanup} from './mssql-p0-partial-cleanup.mjs';

export async function runP0Attempt({names,server,intentPath,minFreeBytes,adapter,exercise,allowIdleMasterSessions=false}){
 if(!adapter||typeof exercise!=='function')throw new Error('Fixture adapter and exercise are required.');
 const facts=await adapter.preflight(names,{server,minFreeBytes,allowIdleMasterSessions});
 const intent=newP0Intent({server,names,files:[facts.dataFileProbe.candidatePath,facts.logFileProbe.candidatePath]});
 const passwords=Object.fromEntries(['migration','bootstrap','runtime'].map(key=>[key,`T${randomBytes(20).toString('hex')}!a9`]));
 const batch=buildP0ProvisionSql({names,server,facts,minFreeBytes,marker:intent.marker,passwords,loginSids:intent.loginSids,allowIdleMasterSessions});
 await writeP0Intent(intentPath,intent);
 let failure,result,cleanupFailure;
 try{
  await adapter.create(batch);
  const observed=await adapter.observe(intent);assertPartialP0Identity(intent,observed);
  if(Object.values(observed.loginSids).some(sid=>sid===null))throw new Error('Fixture login provisioning is incomplete.');
  result=await exercise({intent,observed,passwords});
 }catch(error){failure=error}
 finally{
  try{
   const observed=await adapter.observe(intent);
   if(observed!==null){assertPartialP0Identity(intent,observed);await adapter.cleanup({intent,observed})}
   assertP0IntentCleanup(intent,await adapter.verifyCleanup(intent));
  }catch(error){cleanupFailure=error}
 }
 if(cleanupFailure)throw new AggregateError([...(failure?[failure]:[]),cleanupFailure],'Fixture cleanup is unverified; preserve the intent and inspect ownership.');
 if(failure)throw failure;
 return {result,cleanup:'0 leftovers'};
}
