import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveSingleOrgCredentials} from '../server/mssql-single-org-credentials.js';
const config=()=>({audit:{user:'audit',passwordEnv:'INATTEND_SQL_SECRET_AUDIT'},configuration:{entries:[{companyId:'fixture',runtime:{user:'runtime',passwordEnv:'INATTEND_SQL_SECRET_RUN'},bootstrap:{user:'bootstrap',passwordEnv:'INATTEND_SQL_SECRET_BOOT'}}]}});
const env={INATTEND_SQL_SECRET_AUDIT:'audit-secret',INATTEND_SQL_SECRET_RUN:'runtime-secret',INATTEND_SQL_SECRET_BOOT:'bootstrap-secret'};
test('production credential references are distinct and leave the original configuration unchanged',()=>{
 const input=config(),resolved=resolveSingleOrgCredentials(input,env);
 assert.equal(resolved.audit.password,'audit-secret');assert.equal(resolved.configuration.entries[0].runtime.password,'runtime-secret');
 assert.equal(resolved.configuration.entries[0].bootstrap.password,'bootstrap-secret');assert.equal(input.audit.password,undefined);assert.equal(resolved.audit.passwordEnv,undefined);
});
test('credential references fail closed on inline, missing, reused or unapproved secrets',()=>{
 for(const mutate of [x=>x.audit.password='inline',x=>x.audit.passwordEnv='PATH',x=>x.audit.passwordEnv='INATTEND_SQL_SECRET_MISSING',x=>x.audit.passwordEnv='INATTEND_SQL_SECRET_RUN']){
  const input=config();mutate(input);assert.throws(()=>resolveSingleOrgCredentials(input,env),error=>error.message==='Invalid SQL Server credential configuration.');
 }
 assert.throws(()=>resolveSingleOrgCredentials(config(),{...env,INATTEND_SQL_SECRET_BOOT:env.INATTEND_SQL_SECRET_RUN}),/Invalid SQL Server credential configuration/);
});
