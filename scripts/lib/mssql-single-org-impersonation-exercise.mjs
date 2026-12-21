// Temporary server metadata privilege applies only to the owned fixture migration login.
import assert from 'node:assert/strict';
import {runLocalP0Sqlcmd} from './mssql-p0-sqlcmd.mjs';
import {inspectCompanyImpersonation} from '../../server/mssql-company-impersonation-audit.js';

export async function exerciseImpersonationAudit({fixture,q,execute,pool,login,loginSid}){
 const {intent,observed}=fixture,{server,names,marker,loginSids}=intent;
 if(!/^inattend_p0_[A-Za-z0-9_]+$/.test(login)||!/^0x[0-9a-f]{32}$/i.test(loginSid||''))throw new Error('Invalid fixture login identity');
 const guard=`IF DB_NAME()<>N'master' OR CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_ID(N'${names.database}')<>${observed.databaseId} OR SUSER_SID(N'${names.migration}')<>${loginSids.migration} OR SUSER_SID(N'${login}')<>${loginSid} OR SUSER_SID(N'${names.runtime}')<>${loginSids.runtime} OR SUSER_SID(N'${names.bootstrap}')<>${loginSids.bootstrap} OR NOT EXISTS(SELECT 1 FROM [${names.database}].sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${marker}') THROW 51000,'STOP_FIXTURE_IDENTITY',1;`;
 const expected={server,database:names.database,databaseId:observed.databaseId,login};
 const inspect=()=>inspectCompanyImpersonation(q,(sql,args)=>execute(pool,sql,args),expected);
 await runLocalP0Sqlcmd(`${guard} GRANT VIEW ANY DEFINITION TO [${names.migration}];`);
 try{
  const before=await inspect();assert.equal(before.ok,true,'Fixture principal impersonation baseline must be verifiably clean');
  const target=login.toLowerCase()===names.runtime.toLowerCase()?names.bootstrap:names.runtime;
  await q(`GRANT IMPERSONATE ON USER::[${target}] TO [${login}]`);
  try{assert.equal((await inspect()).ok,false,'Unsafe user impersonation must be detected')}
  finally{await q(`REVOKE IMPERSONATE ON USER::[${target}] FROM [${login}]`)}
  await runLocalP0Sqlcmd(`${guard} GRANT IMPERSONATE ON LOGIN::[${target}] TO [${login}];`);
  try{assert.equal((await inspect()).ok,false,'Unsafe login impersonation must be detected')}
  finally{await runLocalP0Sqlcmd(`${guard} REVOKE IMPERSONATE ON LOGIN::[${target}] FROM [${login}];`)}
  assert.equal((await inspect()).ok,true,'Impersonation removal must be verified');
  return {usersChecked:before.usersChecked,loginsChecked:before.loginsChecked,unsafeUserImpersonationDetected:true,unsafeLoginImpersonationDetected:true};
 }finally{await runLocalP0Sqlcmd(`${guard} REVOKE VIEW ANY DEFINITION FROM [${names.migration}];`)}
}
