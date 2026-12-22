import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {prepareServiceSqlCredential} from '../server/mssql-service-recovery.js';

test('service restores only a matching signed recovery configuration when its credential is missing',async()=>{
 const directory=join(tmpdir(),'service-secrets'),configPath=join(tmpdir(),'recovery.json'),backupPath=join(tmpdir(),'recovery.cms'),reference='sql-app-fixture';
 const env={INATTEND_SERVICE_HOST:'1',INATTEND_SQL_SECRET_REF:reference,INATTEND_SQL_SECRET_DIR_B64:Buffer.from(directory).toString('base64'),INATTEND_SQL_RECOVERY_CONFIG:configPath};
 let available=false,restores=0,verified=0;
 const config={reference,secretDirectory:directory,backupPath,recipientFingerprint:'a'.repeat(64),signerFingerprint:'b'.repeat(64)};
 const deps={resolveConnection:async()=>{if(!available)throw Error('missing');return 'protected'},verifyConfig:async path=>{assert.equal(path,configPath);verified++},read:async path=>path===configPath?Buffer.from(JSON.stringify(config)):Buffer.from('encrypted capsule'),storeFactory:()=>({}),recoveryFactory:()=>({restoreSecret:async(ref,capsule)=>{assert.equal(ref,reference);assert.equal(capsule.toString(),'encrypted capsule');available=true;restores++}})};
 await prepareServiceSqlCredential(env,deps);assert.equal(restores,1);assert.equal(verified,1);
 await prepareServiceSqlCredential(env,deps);assert.equal(restores,1);
 available=false;config.reference='different';await assert.rejects(prepareServiceSqlCredential(env,deps),/recovery failed/i);assert.equal(restores,1);
 await assert.rejects(prepareServiceSqlCredential({...env,INATTEND_SQL_RECOVERY_CONFIG:''},deps),/recovery failed/i);
});
