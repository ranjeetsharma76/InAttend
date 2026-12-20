// Build a cleanup batch only after checking recorded intent against observed
// ownership. The caller must bind parameters and independently verify removal.
import {assertPartialP0Identity} from './mssql-p0-intent.mjs';
import {buildGuardedTeardownSql} from './mssql-p0-teardown.mjs';
import {assertFileProbe} from './mssql-p0-harness.mjs';

export function buildPartialP0Cleanup(intent,observed){
 assertPartialP0Identity(intent,observed);
 return {
  sql:buildGuardedTeardownSql({names:intent.names,server:intent.server,databaseId:observed.databaseId,marker:intent.marker,loginSids:intent.loginSids,allowMissingLogins:true}),
  params:{createdAt:observed.createdAt,dataFile:intent.files[0],logFile:intent.files[1]},
 };
}
export function assertP0IntentCleanup(intent,evidence){
 if(!evidence||evidence.server!==intent.server||evidence.metadataVisible!==true||evidence.databases!==0||evidence.logins!==0||evidence.registeredFiles!==0)throw new Error('Fixture cleanup metadata is incomplete or resources remain.');
 for(const [index,probe] of [evidence.dataFileProbe,evidence.logFileProbe].entries()){
  if(probe?.candidatePath!==intent.files[index])throw new Error('Cleanup file probe does not match the intent.');
  assertFileProbe(probe);
 }
 return true;
}
