import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createWindowsOrgSecretStore} from '../server/modules/integrations/windowsOrgSecretStore.js';
import {resolveOrgArchiveCredentialsFromStore} from '../server/modules/integrations/orgArchiveCredentials.js';
import {createWindowsOrgSecretRecovery} from '../server/modules/integrations/windowsOrgSecretRecovery.js';
import {fileURLToPath} from 'node:url';

test('Windows DPAPI store protects secrets, binds references and refuses overwrite',{skip:process.platform!=='win32'},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'inattend-org-secret-test-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const sid=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],{encoding:'utf8'}).trim();
 execFileSync('icacls.exe',[directory,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`],{stdio:'ignore'});
 const store=createWindowsOrgSecretStore({directory}),secret='fixture-secret-78!09';
 await store.put('admin-a',secret);
 const bytes=await readFile(join(directory,'admin-a.dpapi'));assert.equal(bytes.includes(Buffer.from(secret)),false);
 assert.equal(await store.get('admin-a'),secret);
 const entries=await resolveOrgArchiveCredentialsFromStore([{connection:{user:'example',secretRef:'admin-a'}}],store);
 assert.equal(entries[0].connection.password,secret);
 await copyFile(join(directory,'admin-a.dpapi'),join(directory,'admin-b.dpapi'));
 await assert.rejects(store.get('admin-b'),/protected secret operation failed/i);
 await assert.rejects(store.put('admin-a','replacement'),/protected secret operation failed/i);
 await assert.rejects(store.get('../admin-a'),/protected secret operation failed/i);
 await assert.rejects(store.get('missing'),/protected secret operation failed/i);
 execFileSync('icacls.exe',[directory,'/grant','*S-1-1-0:(OI)(CI)M'],{stdio:'ignore'});
 await assert.rejects(store.put('unsafe-directory','another-secret'),/protected secret operation failed/i);
});

test('signed encrypted recovery capsule restores a secret into a new protected store',{skip:process.platform!=='win32'},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'inattend-org-recovery-test-'));t.after(()=>rm(directory,{recursive:true,force:true}));
 const sid=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],{encoding:'utf8'}).trim();
 execFileSync('icacls.exe',[directory,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`],{stdio:'ignore'});
 const helper=fileURLToPath(new URL('./fixtures/org-recovery-certs.ps1',import.meta.url));
 const env={...process.env,PSModulePath:join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','Modules')};
 const certs=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',helper,'create',directory],{encoding:'utf8',env}));
 t.after(()=>execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',helper,'cleanup',directory,certs.signerThumb,certs.recipientThumb],{stdio:'ignore',env}));
 const first=createWindowsOrgSecretStore({directory});await first.put('original','fixture-recovery-secret-23!');
 const recovery=createWindowsOrgSecretRecovery({store:first,recipientFingerprint:certs.recipientHash,signerFingerprint:certs.signerHash});
 const capsule=await recovery.exportSecret('original',join(directory,'recovery.cer'));
 assert.equal(capsule.includes(Buffer.from('fixture-recovery-secret-23!')),false);
 const secondDirectory=await mkdtemp(join(directory,'restored-'));
 const restored=createWindowsOrgSecretStore({directory:secondDirectory});
 const importer=createWindowsOrgSecretRecovery({store:restored,recipientFingerprint:certs.recipientHash,signerFingerprint:certs.signerHash});
 const untrusted=createWindowsOrgSecretRecovery({store:restored,recipientFingerprint:certs.recipientHash,signerFingerprint:'a'.repeat(64)});
 await assert.rejects(untrusted.restoreSecret('original',capsule),/recovery operation failed/i);
 const wrongRecipient=createWindowsOrgSecretRecovery({store:restored,recipientFingerprint:'b'.repeat(64),signerFingerprint:certs.signerHash});
 await assert.rejects(wrongRecipient.restoreSecret('original',capsule),/recovery operation failed/i);
 execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',helper,'remove-recipient',directory,certs.signerThumb,certs.recipientThumb],{stdio:'ignore',env});
 try{await assert.rejects(importer.restoreSecret('original',capsule),/recovery operation failed/i)}
 finally{execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',helper,'import-recipient',directory,certs.signerThumb,certs.recipientThumb],{stdio:'ignore',env})}
 await assert.rejects(importer.restoreSecret('different',capsule),/recovery operation failed/i);
 const tampered=Buffer.from(capsule);tampered[tampered.length-10]^=1;await assert.rejects(importer.restoreSecret('original',tampered),/recovery operation failed/i);
 const recoveryCli=fileURLToPath(new URL('../scripts/windows/recover-org-secret.mjs',import.meta.url));
 const config={reference:'original',secretDirectory:directory,backupPath:join(directory,'credential.cms'),recipientCertificate:join(directory,'recovery.cer'),recipientFingerprint:certs.recipientHash,signerFingerprint:certs.signerHash};
 const configPath=join(directory,'recovery.json');await writeFile(configPath,JSON.stringify(config));
 execFileSync(process.execPath,[recoveryCli,'export',configPath],{stdio:'ignore'});
 await writeFile(configPath,JSON.stringify({...config,secretDirectory:secondDirectory}));
 execFileSync(process.execPath,[recoveryCli,'restore',configPath],{stdio:'ignore'});
 assert.equal(await restored.get('original'),'fixture-recovery-secret-23!');
 await assert.rejects(importer.restoreSecret('original',capsule),/protected secret operation failed/i);
});
