import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {isAbsolute,join} from 'node:path';

const script=fileURLToPath(new URL('../../../scripts/windows/org-secret-recovery.ps1',import.meta.url));
const failed=()=>new Error('Windows secret recovery operation failed.');
const fingerprint=x=>typeof x==='string'&&/^[a-f0-9]{64}$/i.test(x);

// CMS signs the reference and secret, then encrypts to the offline recovery
// certificate. The recipient private key need not exist on the service host.
export function createWindowsOrgSecretRecovery({store,recipientFingerprint,signerFingerprint}){
 if(process.platform!=='win32'||typeof store?.get!=='function'||typeof store?.put!=='function'||!fingerprint(recipientFingerprint)||!fingerprint(signerFingerprint)||recipientFingerprint.toLowerCase()===signerFingerprint.toLowerCase())throw failed();
 const run=(operation,reference,recipient,input)=>new Promise((resolve,reject)=>{
  if(!/^[a-z0-9][a-z0-9-]{0,79}$/.test(reference||'')||typeof recipient!=='string'||input.length>131072)return reject(failed());
  const root=process.env.SystemRoot;if(!root||!isAbsolute(root))return reject(failed());
  const child=spawn(join(root,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,operation,reference,recipient,recipientFingerprint,signerFingerprint],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  let size=0,bad=false;const chunks=[],timer=setTimeout(()=>child.kill(),30000);timer.unref();
  child.stdout.on('data',x=>{size+=x.length;if(size>131072){bad=true;child.kill()}else chunks.push(x)});child.stderr.resume();child.stdin.on('error',()=>{});child.on('error',()=>reject(failed()));
  child.on('close',code=>{clearTimeout(timer);code===0&&!bad?resolve(Buffer.concat(chunks).toString('utf8')):reject(failed())});child.stdin.end(input);
 });
 return Object.freeze({
  async exportSecret(reference,recipientCertificate){
   if(typeof recipientCertificate!=='string'||!isAbsolute(recipientCertificate)||recipientCertificate.startsWith('\\\\'))throw failed();
   const secret=await store.get(reference),record=Buffer.from(JSON.stringify({reference,secret}),'utf8');
   try{const encoded=await run('export',reference,recipientCertificate,record.toString('base64'));const bytes=Buffer.from(encoded,'base64');if(!bytes.length||bytes.length>65536||bytes.toString('base64')!==encoded)throw failed();return bytes}finally{record.fill(0)}
  },
  async restoreSecret(reference,backup){
   if(!Buffer.isBuffer(backup)||!backup.length||backup.length>65536)throw failed();
   const encoded=await run('restore',reference,'unused',backup.toString('base64'));
   const bytes=Buffer.from(encoded,'base64');try{if(!bytes.length||bytes.length>4096||bytes.toString('base64')!==encoded)throw failed();await store.put(reference,bytes.toString('utf8'))}finally{bytes.fill(0)}
  }
 });
}
