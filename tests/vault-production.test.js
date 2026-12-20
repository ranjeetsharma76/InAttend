import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('production vault uses a persistent key and refuses ephemeral fallback',()=>{
 const env={...process.env,NODE_ENV:'production',INATTEND_SETUP_KEY:'setup-does-not-replace-production-key',INATTEND_SECRET_KEY:'test-only-persistent-key-32-characters'};
 const run=(script,e=env)=>spawnSync(process.execPath,['--input-type=module','-e',script],{env:e,encoding:'utf8'});
 const encrypted=run("import {encryptSecret} from './server/crypto-vault.js'; process.stdout.write(encryptSecret('vault-roundtrip'))");
 assert.equal(encrypted.status,0);
 const decrypted=run("import {decryptSecret} from './server/crypto-vault.js'; process.stdout.write(decryptSecret(process.env.TEST_CIPHERTEXT))",{...env,TEST_CIPHERTEXT:encrypted.stdout});
 assert.equal(decrypted.status,0);assert.equal(decrypted.stdout,'vault-roundtrip');
 const missing=run("import {encryptSecret} from './server/crypto-vault.js'; encryptSecret('value')",{...env,INATTEND_SECRET_KEY:''});
 assert.notEqual(missing.status,0);assert.match(missing.stderr,/persistent INATTEND_SECRET_KEY/);
});
