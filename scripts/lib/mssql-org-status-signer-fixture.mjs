// Marker-guarded, disposable server-level certificate signer for metadata tests.
import {writeFile,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {runLocalP0Sqlcmd} from './mssql-p0-sqlcmd.mjs';

export async function withOrgStatusSigner({fixture,directory,q,work}){
 const {names,server,marker}=fixture.intent,{databaseId}=fixture.observed;
 const suffix=names.database.slice('inattend_p0_'.length);
 if(!/^\d{14}_[a-f0-9]{8}$/.test(suffix))throw Error('Invalid fixture identifier.');
 const name=`inattend_p0_status_${suffix}`,path=join(directory,`${names.database}.status-signer-intent.json`);
 const row=(await q("SELECT CERTENCODED(CERT_ID(N'inattend_org_status_cert')) cert, CONVERT(varchar(128),thumbprint,2) thumb FROM sys.certificates WHERE name=N'inattend_org_status_cert'"))[0];
 if(!Buffer.isBuffer(row?.cert)||!/^[0-9a-f]+$/i.test(row.thumb||''))throw Error('Fixture status certificate unavailable.');
 await writeFile(path,JSON.stringify({server,database:names.database,databaseId,marker,name,thumb:row.thumb}),{flag:'wx'});
 const guard=`IF DB_NAME()<>N'master' OR CONVERT(nvarchar(128),SERVERPROPERTY('ServerName'))<>N'${server}' OR DB_ID(N'${names.database}')<>${databaseId} OR NOT EXISTS(SELECT 1 FROM [${names.database}].sys.extended_properties WHERE class=0 AND name=N'inattend_p0_marker' AND CONVERT(nvarchar(128),value)=N'${marker}') THROW 51000,'STOP_FIXTURE_IDENTITY',1;`;
 const check=`IF NOT EXISTS(SELECT 1 FROM sys.certificates WHERE name=N'${name}' AND CONVERT(varchar(128),thumbprint,2)=N'${row.thumb}') THROW 51000,'STOP_CERT_IDENTITY',1;`;
 let completed=false;
 try{
  await runLocalP0Sqlcmd(`${guard} IF CERT_ID(N'${name}') IS NOT NULL OR SUSER_ID(N'${name}') IS NOT NULL THROW 51000,'STOP_SIGNER_COLLISION',1; CREATE CERTIFICATE [${name}] FROM BINARY=0x${row.cert.toString('hex')}; CREATE LOGIN [${name}] FROM CERTIFICATE [${name}]; REVOKE CONNECT SQL FROM [${name}];`);
  const grant=async login=>{if(!/^inattend_p0_[a-z0-9_]+$/i.test(login))throw Error('Invalid fixture login.');await runLocalP0Sqlcmd(`${guard} ${check} IF SUSER_ID(N'${login}') IS NULL THROW 51000,'STOP_LOGIN_MISSING',1; GRANT VIEW DEFINITION ON LOGIN::[${login}] TO [${name}];`)};
  const revoke=async login=>{if(!/^inattend_p0_[a-z0-9_]+$/i.test(login))throw Error('Invalid fixture login.');await runLocalP0Sqlcmd(`${guard} ${check} IF SUSER_ID(N'${login}') IS NOT NULL REVOKE VIEW DEFINITION ON LOGIN::[${login}] FROM [${name}];`)};
  const alterAny=async(login,enable)=>{if(!/^inattend_p0_extra_audit_[0-9a-f_]+$/i.test(login))throw Error('Invalid fixture operator.');await runLocalP0Sqlcmd(`${guard} ${check} IF SUSER_ID(N'${login}') IS NOT NULL ${enable?'GRANT':'REVOKE'} ALTER ANY LOGIN ${enable?'TO':'FROM'} [${login}];`)};
  await grant(names.runtime);await grant(names.bootstrap);
  const result=await work({grant,revoke,alterAny,guard,check,name});completed=true;return result;
 }finally{
  await runLocalP0Sqlcmd(`${guard} ${check} IF SUSER_ID(N'${names.runtime}') IS NOT NULL REVOKE VIEW DEFINITION ON LOGIN::[${names.runtime}] FROM [${name}]; IF SUSER_ID(N'${names.bootstrap}') IS NOT NULL REVOKE VIEW DEFINITION ON LOGIN::[${names.bootstrap}] FROM [${name}]; IF SUSER_ID(N'${name}') IS NOT NULL DROP LOGIN [${name}]; DROP CERTIFICATE [${name}];`);
  if(completed)await unlink(path);
 }
}
