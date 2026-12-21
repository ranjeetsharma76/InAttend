import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createOrgAdminLoginDeployment} from '../server/modules/integrations/orgAdminLoginDeployment.js';

test('login deployment checks pinned target before writing an intent or secret',async()=>{
 const target={serverName:'server',database:'inattend',databaseId:9,organizationId:randomUUID(),companyIds:[randomUUID()],operatorLogin:'operator',statusSigner:'signer',signerThumbprint:'a'.repeat(40),statusSignerSid:'ab'};
 let writes=0;
 const transaction=async fn=>fn(async()=>[{server_name:'different',database_name:'inattend',database_id:9,login_name:'operator',owner_role:1,login_admin:1,signer_thumb:target.signerThumbprint,signer_sid:'ab'}]);
 const deployment=createOrgAdminLoginDeployment({target,transaction,secretStore:{put:async()=>writes++,get:async()=>''},recordIntent:async()=>writes++,grantStatusVisibility:async()=>writes++});
 await assert.rejects(deployment({tenant:target.organizationId,company:target.companyIds[0],user:randomUUID(),reason:'test'}),/deployment failed/i);
 assert.equal(writes,0);
});

test('login deployment rejects malformed targets and inputs without reaching SQL',async()=>{
 const target={serverName:'server',database:'inattend',databaseId:9,organizationId:randomUUID(),companyIds:[randomUUID()],operatorLogin:'operator',statusSigner:'signer',signerThumbprint:'a'.repeat(40),statusSignerSid:'ab'};
 const dependencies={target,transaction:async()=>{throw Error('unexpected')},secretStore:{put:async()=>{},get:async()=>{}},recordIntent:async()=>{},grantStatusVisibility:async()=>{}};
 assert.throws(()=>createOrgAdminLoginDeployment({...dependencies,target:{...target,statusSigner:'x]; DROP LOGIN x--'}}),/deployment failed/i);
 const deployment=createOrgAdminLoginDeployment(dependencies);
 await assert.rejects(deployment({tenant:'bad',company:randomUUID(),user:randomUUID(),reason:'test'}),/deployment failed/i);
});

test('a failed visibility grant leaves a recorded inactive deployment without exposing its secret',async()=>{
 const target={serverName:'server',database:'inattend',databaseId:9,organizationId:randomUUID(),companyIds:[randomUUID()],operatorLogin:'operator',statusSigner:'signer',signerThumbprint:'a'.repeat(40),statusSignerSid:'ab'};
 const events=[],secrets=new Map();let savedIntent;
 const q=async(sql)=>{
  if(sql.includes('SERVERPROPERTY'))return [{server_name:'server',database_name:'inattend',database_id:9,login_name:'operator',owner_role:1,login_admin:1,signer_thumb:target.signerThumbprint,signer_sid:'ab',cert_sid:'ab',signer_type:'C',signed_count:3}];
  if(sql.includes('SELECT COUNT(*) n FROM dbo.inattend_company_tenants'))return [{n:1}];
  if(sql.includes('existing_login'))return [{existing_login:null,existing_user:null}];
  events.push(sql.includes('CREATE LOGIN')?'login':sql.includes('CREATE USER')?'user':'company');return [];
 };
 const deployment=createOrgAdminLoginDeployment({target,transaction:fn=>fn(q),secretStore:{put:async(k,v)=>secrets.set(k,v),get:async k=>secrets.get(k)},recordIntent:async x=>{savedIntent=x},grantStatusVisibility:async()=>{throw Error('denied')}});
 let failure;try{await deployment({tenant:target.organizationId,company:target.companyIds[0],user:randomUUID(),reason:'test'})}catch(e){failure=e}
 assert.equal(failure?.phase,'server visibility grant');assert.deepEqual(events,['login','user','company']);
 assert.ok(savedIntent&&secrets.has(savedIntent.reference));assert.doesNotMatch(JSON.stringify(failure),new RegExp(secrets.get(savedIntent.reference)));
});
