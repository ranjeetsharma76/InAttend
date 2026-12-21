import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createOrgArchiveSqlIdentity} from '../server/modules/integrations/orgArchiveSqlIdentity.js';
import {resolveOrgArchiveCredentials,resolveOrgArchiveCredentialsFromStore} from '../server/modules/integrations/orgArchiveCredentials.js';

const driver={ConnectionPool:class{},Request:class{},Transaction:class{}};
const entry=()=>({userId:randomUUID(),companyId:randomUUID(),tenantId:randomUUID(),serverName:'sql',database:'fixture',databaseId:8,sid:'AB01',connection:{user:'individual',password:'fixture',server:'sql',database:'fixture',options:{encrypt:true,trustServerCertificate:false}}});

test('per-person archive configuration requires unique identities and verified TLS',()=>{
 const e=entry();
 assert.throws(()=>createOrgArchiveSqlIdentity({entries:[{...e,connection:{...e.connection,options:{encrypt:true,trustServerCertificate:true}}}],driver}),/identity is unavailable/i);
 assert.throws(()=>createOrgArchiveSqlIdentity({entries:[e,{...e,userId:randomUUID()}],driver}),/identity is unavailable/i);
 assert.throws(()=>createOrgArchiveSqlIdentity({entries:[{...e,sid:'xyz'}],driver}),/identity is unavailable/i);
 assert.throws(()=>createOrgArchiveSqlIdentity({entries:[e,{...entry(),serverName:'other',connection:{...entry().connection,user:'other'}}],driver}),/identity is unavailable/i);
});

test('organization identity secrets require distinct environment references',()=>{
 const a=entry(),b=entry(),make=(e,ref)=>({...e,connection:{user:e.connection.user,passwordEnv:ref}});
 const env={INATTEND_SQL_SECRET_A:'first',INATTEND_SQL_SECRET_B:'second'};
 const resolved=resolveOrgArchiveCredentials([make(a,'INATTEND_SQL_SECRET_A'),make(b,'INATTEND_SQL_SECRET_B')],env);
 assert.equal(resolved[0].connection.password,'first');assert.equal('passwordEnv' in resolved[0].connection,false);
 assert.throws(()=>resolveOrgArchiveCredentials([a],env),/credential references/i);
 assert.throws(()=>resolveOrgArchiveCredentials([make(a,'INATTEND_SQL_SECRET_A'),make(b,'INATTEND_SQL_SECRET_A')],env),/credential references/i);
 assert.throws(()=>resolveOrgArchiveCredentials([make(a,'INATTEND_SQL_SECRET_A'),make(b,'INATTEND_SQL_SECRET_B')],{...env,INATTEND_SQL_SECRET_B:'first'}),/credential references/i);
 assert.throws(()=>resolveOrgArchiveCredentials([make(a,'INATTEND_SQL_SECRET_MISSING')],env),/credential references/i);
});

test('protected store resolution fails closed on duplicate, missing or reused secrets',async()=>{
 const a=entry(),b=entry(),make=(e,ref)=>({...e,connection:{user:e.connection.user,secretRef:ref}});
 const store={get:async ref=>({first:'secret-1',second:'secret-2',same:'secret-1'})[ref]};
 const resolved=await resolveOrgArchiveCredentialsFromStore([make(a,'first'),make(b,'second')],store);
 assert.equal(resolved[0].connection.password,'secret-1');assert.equal('secretRef' in resolved[0].connection,false);
 await assert.rejects(resolveOrgArchiveCredentialsFromStore([make(a,'first'),make(b,'same')],store),/credential references/i);
 await assert.rejects(resolveOrgArchiveCredentialsFromStore([make(a,'first'),make(b,'first')],store),/credential references/i);
 await assert.rejects(resolveOrgArchiveCredentialsFromStore([make(a,'missing')],store),/credential references/i);
});

test('per-person archive rejects forged identity and missing session before opening a connection',async()=>{
 const e=entry(),change=createOrgArchiveSqlIdentity({entries:[e],driver});
 const user={id:e.userId,home_company_id:e.companyId,company_id:e.companyId,tenant_id:e.tenantId,companies:[e.companyId]};
 const request={user,sessionTokenHash:'a'.repeat(64),id:randomUUID(),kind:'mapping',restore:false,rowVersion:1,reason:'reason'};
 for(const overrides of [{user:{...user,id:randomUUID()}},{user:{...user,tenant_id:randomUUID()}},{user:{...user,home_company_id:randomUUID()}},{sessionTokenHash:''},{rowVersion:0}])await assert.rejects(change({...request,...overrides}),/identity is unavailable/i);
});
