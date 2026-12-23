import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveSingleIdentityConnection} from './mssql-single-identity-secret.js';
import {createWindowsOrgSecretStore} from './modules/integrations/windowsOrgSecretStore.js';
import {createWindowsOrgSecretRecovery} from './modules/integrations/windowsOrgSecretRecovery.js';

const script=fileURLToPath(new URL('../scripts/windows/verify-recovery-config.ps1',import.meta.url));
const fail=()=>new Error('SQL service credential recovery failed.');
const localPath=p=>typeof p==='string'&&isAbsolute(p)&&!p.startsWith('\\\\')&&!/[\r\n]/.test(p);

async function verifyProtectedConfig(path){
 if(process.platform!=='win32'||!localPath(path)||!localPath(process.env.SystemRoot))throw fail();
 const executable=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 await new Promise((done,reject)=>{
  const child=spawn(executable,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,path],{windowsHide:true,stdio:['ignore','pipe','pipe']});
  let output='',size=0;const timer=setTimeout(()=>child.kill(),30000);timer.unref();
  child.stdout.on('data',chunk=>{size+=chunk.length;if(size>32)child.kill();else output+=chunk.toString('utf8')});child.stderr.resume();
  child.on('error',()=>reject(fail()));child.on('close',code=>{clearTimeout(timer);code===0&&output==='ok'?done():reject(fail())});
 });
}

// The service restores a signed, encrypted capsule only when its own DPAPI
// secret is absent. Restore runs under the service's Windows identity.
export async function prepareServiceSqlCredential(env=process.env,{read=readFile,verifyConfig=verifyProtectedConfig,resolveConnection=resolveSingleIdentityConnection,storeFactory=createWindowsOrgSecretStore,recoveryFactory=createWindowsOrgSecretRecovery}={}){
 if(env.INATTEND_SERVICE_HOST!=='1'||!env.INATTEND_SQL_SECRET_REF)return;
 try{await resolveConnection(env);return}catch{}
 const configPath=env.INATTEND_SQL_RECOVERY_CONFIG;
 if(!localPath(configPath))throw fail();
 await verifyConfig(configPath);
 const bytes=await read(configPath);if(bytes.length>65536)throw fail();
 let cfg;try{cfg=JSON.parse(bytes.toString('utf8'))}catch{throw fail()}
 if(!cfg||typeof cfg!=='object'||Array.isArray(cfg))throw fail();
 const encoded=env.INATTEND_SQL_SECRET_DIR_B64;
 let directory=env.INATTEND_SQL_SECRET_DIR;
 if(encoded){const decoded=Buffer.from(encoded,'base64');if(decoded.toString('base64')!==encoded||decoded.length>4096)throw fail();directory=decoded.toString('utf8')}
 if(!localPath(directory)||!localPath(cfg.secretDirectory)||!localPath(cfg.backupPath)||resolve(directory).toLowerCase()!==resolve(cfg.secretDirectory).toLowerCase()||cfg.reference!==env.INATTEND_SQL_SECRET_REF)throw fail();
 const backup=await read(cfg.backupPath);if(!Buffer.isBuffer(backup)||!backup.length||backup.length>65536)throw fail();
 const store=storeFactory({directory});
 const recovery=recoveryFactory({store,recipientFingerprint:cfg.recipientFingerprint,signerFingerprint:cfg.signerFingerprint});
 await recovery.restoreSecret(cfg.reference,backup);
 await resolveConnection(env);
}
