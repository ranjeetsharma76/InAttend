// Export or restore one signed, encrypted credential backup. No plaintext files.
import {readFile,open,stat} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {createWindowsOrgSecretStore} from '../../server/modules/integrations/windowsOrgSecretStore.js';
import {createWindowsOrgSecretRecovery} from '../../server/modules/integrations/windowsOrgSecretRecovery.js';

const [operation,path,...extra]=process.argv.slice(2);
try{
 if(!['export','restore'].includes(operation)||!path||!isAbsolute(path)||extra.length)throw Error();
 const raw=await readFile(path,'utf8');if(raw.length>65536)throw Error();
 const c=JSON.parse(raw);
 if(!isAbsolute(c.secretDirectory||'')||!isAbsolute(c.backupPath||'')||c.secretDirectory.startsWith('\\\\')||typeof c.reference!=='string')throw Error();
 const store=createWindowsOrgSecretStore({directory:c.secretDirectory});
 const recovery=createWindowsOrgSecretRecovery({store,recipientFingerprint:c.recipientFingerprint,signerFingerprint:c.signerFingerprint});
 if(operation==='export'){
  if(!isAbsolute(c.recipientCertificate||'')||c.recipientCertificate.startsWith('\\\\'))throw Error();
  const capsule=await recovery.exportSecret(c.reference,c.recipientCertificate);
  const file=await open(c.backupPath,'wx',0o600);try{await file.writeFile(capsule);await file.sync()}finally{await file.close()}
 }else{
  const info=await stat(c.backupPath);if(!info.isFile()||info.size<1||info.size>65536)throw Error();
  await recovery.restoreSecret(c.reference,await readFile(c.backupPath));
 }
 console.log(JSON.stringify({operation,reference:c.reference,completed:true}));
}catch{console.error('Windows secret recovery operation failed.');process.exitCode=1}
