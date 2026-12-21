// Test-only SQL logins: unique SIDs and durable cleanup intent, never production.
import {randomBytes} from 'node:crypto';
import {writeFile,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {runLocalP0Sqlcmd} from './mssql-p0-sqlcmd.mjs';

export async function withDisposableBootstrapLogins({fixture,directory,q,work,labels=['a','b'],beforeDrop}){
 const {intent,observed}=fixture,{names,server,marker}=intent;
 const suffix=names.database.slice('inattend_p0_'.length);
 if(!/^\d{14}_[a-f0-9]{8}$/.test(suffix))throw new Error('Invalid fixture suffix.');
 if(!Array.isArray(labels)||!labels.length||new Set(labels).size!==labels.length||labels.some(x=>!['a','b','c','audit'].includes(x)))throw new Error('Invalid fixture login labels.');
 const entries=labels.map(label=>({name:`inattend_p0_extra_${label}_${suffix}`,sid:`0x${randomBytes(16).toString('hex')}`,password:`T${randomBytes(20).toString('hex')}!a9`}));
 const sidecar=join(directory,`${names.database}.extra-login-intent.json`);
 await writeFile(sidecar,JSON.stringify({server,database:names.database,databaseId:observed.databaseId,marker,logins:entries.map(({name,sid})=>({name,sid}))}),{flag:'wx'});
 const guard=`IF DB_NAME()<>N'master' OR CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_ID(N'${names.database}')<>${observed.databaseId} OR NOT EXISTS(SELECT 1 FROM [${names.database}].sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${marker}') THROW 51000,'STOP_FIXTURE_IDENTITY',1;`;
 let completed=false;
 try{
  for(const e of entries){
   await runLocalP0Sqlcmd(`${guard}\nIF SUSER_ID(N'${e.name}') IS NOT NULL THROW 51000,'STOP_LOGIN_COLLISION',1; CREATE LOGIN [${e.name}] WITH PASSWORD=N'${e.password}',SID=${e.sid},CHECK_POLICY=ON;`);
   await q(`CREATE USER [${e.name}] FOR LOGIN [${e.name}]`);
  }
  const result=await work(entries);completed=true;return result;
 }finally{
  for(const e of entries){
   if(beforeDrop)await beforeDrop(e);
   await runLocalP0Sqlcmd(`${guard}\nIF SUSER_ID(N'${e.name}') IS NOT NULL BEGIN IF SUSER_SID(N'${e.name}')<>${e.sid} THROW 51000,'STOP_LOGIN_SID',1; IF EXISTS(SELECT 1 FROM sys.dm_exec_sessions WHERE is_user_process=1 AND security_id=${e.sid}) THROW 51000,'STOP_ACTIVE_LOGIN',1; DROP LOGIN [${e.name}]; END; IF SUSER_ID(N'${e.name}') IS NOT NULL THROW 51000,'STOP_LOGIN_REMAINS',1;`);
  }
  // Preserve sidecar for diagnosis if the exercise failed, even after safe cleanup.
  if(completed)await unlink(sidecar);
 }
}
