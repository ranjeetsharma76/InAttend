import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {isAbsolute,join} from 'node:path';

const script=fileURLToPath(new URL('../../../scripts/windows/org-secret-store.ps1',import.meta.url));
const failed=()=>new Error('Windows protected secret operation failed.');

// DPAPI CurrentUser binds secrets to the Windows service identity. The caller
// must arrange a protected persistent directory and a recovery process.
export function createWindowsOrgSecretStore({directory}){
 if(process.platform!=='win32'||typeof directory!=='string'||!isAbsolute(directory)||directory.startsWith('\\\\'))throw failed();
 const run=(operation,reference,input='')=>new Promise((resolve,reject)=>{
  if(typeof reference!=='string'||!/^[a-z0-9][a-z0-9-]{0,79}$/.test(reference))return reject(failed());
  const systemRoot=process.env.SystemRoot;if(typeof systemRoot!=='string'||!isAbsolute(systemRoot))return reject(failed());
  const executable=join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const child=spawn(executable,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',script,operation,directory,reference],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  const timer=setTimeout(()=>child.kill(),30000);timer.unref();
  const chunks=[];let size=0,bad=false;
  child.stdout.on('data',data=>{size+=data.length;if(size>16384){bad=true;child.kill()}else chunks.push(data)});
  child.stderr.resume();child.on('error',()=>reject(failed()));child.stdin.on('error',()=>{});
  child.on('close',code=>{clearTimeout(timer);code===0&&!bad?resolve(Buffer.concat(chunks).toString('utf8')):reject(failed())});
  child.stdin.end(input);
 });
 return Object.freeze({
  async check(){if(await run('check','preflight')!=='ok')throw failed()},
  async put(reference,secret){if(typeof secret!=='string'||!secret||Buffer.byteLength(secret)>4096)throw failed();if(await run('put',reference,Buffer.from(secret,'utf8').toString('base64'))!=='ok')throw failed()},
  async get(reference){const value=await run('get',reference);if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw failed();const result=Buffer.from(value,'base64');if(!result.length||result.length>4096)throw failed();return result.toString('utf8')}
 });
}
