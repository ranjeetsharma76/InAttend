import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

test('packaged Windows secret store protects and retrieves a synthetic SQL credential',{skip:process.platform!=='win32'},async t=>{
 const root=resolve(process.env.INATTEND_PACKAGE_ROOT||'.');
 const {createWindowsOrgSecretStore}=await import(pathToFileURL(join(root,'server/modules/integrations/windowsOrgSecretStore.js')));
 const directory=await mkdtemp(join(tmpdir(),'inattend-package-secret-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const sid=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],{encoding:'utf8',windowsHide:true}).trim();
 assert.match(sid,/^S-1-/);
 execFileSync('icacls.exe',[directory,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`],{windowsHide:true,stdio:'ignore'});
 const store=createWindowsOrgSecretStore({directory}),ref='sql-app-fixture',secret='Server=fixture;Password=SyntheticOnly!;';
 await store.check();await store.put(ref,secret);assert.equal(await store.get(ref),secret);
 assert.equal((await readFile(join(directory,ref+'.dpapi'))).includes(Buffer.from(secret)),false);
 await assert.rejects(store.put(ref,'must-not-overwrite'));assert.equal(await store.get(ref),secret);
});
