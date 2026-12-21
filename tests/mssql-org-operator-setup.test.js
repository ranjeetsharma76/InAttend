import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {buildOrgOperatorSetupSql} from '../scripts/lib/mssql-org-operator-setup.mjs';

const target=()=>({serverName:'SERVER',database:'inattend',databaseId:7,authorityLogin:'DOMAIN\\administrator',operatorLogin:'org_operator',statusSigner:'org_signer',operatorSid:'1234',authoritySid:'abcd',signerThumbprint:'a'.repeat(40),tenant:randomUUID(),company:randomUUID(),reason:'approved setup'});

test('operator setup pins identities and records audited changes',()=>{
 const sql=buildOrgOperatorSetupSql(target());
 assert.match(sql,/CONTROL SERVER/);assert.match(sql,/ORIGINAL_LOGIN\(\)/);
 assert.match(sql,/CREATE CERTIFICATE/);assert.match(sql,/GRANT ALTER ANY LOGIN/);
 assert.match(sql,/organization\.operator_configured/);assert.match(sql,/BEGIN TRAN/);
});

test('operator setup refuses identifier injection and equal authority identities',()=>{
 const t=target();
 for(const change of [{operatorLogin:'a]; DROP LOGIN x--'},{authoritySid:t.operatorSid},{database:"db'; DROP DATABASE x--"},{statusSigner:t.operatorLogin},{company:'bad'}])assert.throws(()=>buildOrgOperatorSetupSql({...t,...change}),/Invalid organization operator setup/);
 assert.match(buildOrgOperatorSetupSql({...t,reason:"manager's approval"}),/manager''s approval/);
});
