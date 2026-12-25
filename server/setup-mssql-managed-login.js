import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {lstat,unlink} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createWindowsOrgSecretStore} from './modules/integrations/windowsOrgSecretStore.js';
import {parseMssqlSetupState} from './bootstrap-discovery.js';

const helper=fileURLToPath(new URL('../scripts/windows/managed-sql-setup-login.ps1',import.meta.url));
const failure=()=>new Error('Automatic temporary SQL login operation failed. Check Windows SQL administrator access and the SQL connection settings.');
const targetOf=cfg=>({server:cfg.server,port:cfg.port,instance:cfg.instance,database:cfg.database,encrypt:cfg.encrypt,trustServerCertificate:cfg.trustServerCertificate});

// Verify the new permanent application identity independently before retiring
// the privileged setup login. Never expose its connection string or password.
export async function verifyManagedSqlRuntime(cfg,identities,{directory,storeFactory=createWindowsOrgSecretStore,driver}={}){
 const refs=(identities?.envLines||[]).filter(line=>line.startsWith('INATTEND_SQL_SECRET_REF='));
 if(refs.length!==1||!identities?.applicationLogin||typeof directory!=='string'||!isAbsolute(directory))throw failure();
 const ref=refs[0].slice('INATTEND_SQL_SECRET_REF='.length);
 if(!/^sql-app-[a-f0-9]{32}$/.test(ref))throw failure();
 const connection=await storeFactory({directory}).get(ref);
 const sql=driver||(await import('mssql')).default;
 const pool=new sql.ConnectionPool(connection);
 try{
  await pool.connect();
  const row=(await pool.request().query("SELECT DB_NAME() AS database_name,ORIGINAL_LOGIN() AS login_name,IS_ROLEMEMBER(N'db_owner') AS is_owner")).recordset?.[0];
  if(!row||row.is_owner==null||String(row.database_name).toLowerCase()!==cfg.database.toLowerCase()||String(row.login_name).toLowerCase()!==identities.applicationLogin.toLowerCase()||Number(row.is_owner)!==0)throw failure();
  const state=parseMssqlSetupState((await pool.request().query('EXEC dbo.inattend_bootstrap_setup_state')).recordset);
  if(state.setupRequired||state.setupRecoveryRequired||state.activeSystemAdminCount<1)throw failure();
 }finally{await pool.close().catch(()=>{})}
}

async function invokeWindows(operation,descriptor){
 if(process.platform!=='win32'||!isAbsolute(process.env.SystemRoot||''))throw failure();
 return await new Promise((resolve,reject)=>{
  const child=spawn(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',helper,operation],{windowsHide:true,stdio:['pipe','pipe','pipe']});
  let output='',size=0,settled=false;const timer=setTimeout(()=>child.kill(),45000);timer.unref();
  const done=(err,value)=>{if(settled)return;settled=true;clearTimeout(timer);err?reject(failure()):resolve(value)};
  child.stdout.on('data',chunk=>{size+=chunk.length;if(size>8192)child.kill();else output+=chunk.toString('utf8')});
  child.stderr.resume();child.stdin.on('error',()=>{});child.on('error',()=>done(true));
  child.on('close',code=>code===0&&size<=8192?done(false,output):done(true));
  child.stdin.end(JSON.stringify(descriptor));
 });
}

export function createManagedSqlSetup({directory,storeFactory=createWindowsOrgSecretStore,invoke=invokeWindows,random=randomBytes,removeReceipt}={}){
 if(typeof directory!=='string'||!isAbsolute(directory))throw failure();
 const store=storeFactory({directory});let current=null,busy=false;
 const reference=id=>`setup-managed-${id}`;
 const retireReceipt=removeReceipt||(async ref=>{
  if(!/^setup-managed-[a-f0-9]{32}$/.test(ref))throw failure();
  await store.check();const file=join(directory,`${ref}.dpapi`),stat=await lstat(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size>16384)throw failure();
  await unlink(file);
 });
 async function get(id,cfg){
  if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id))throw failure();
  let d;try{d=JSON.parse(await store.get(reference(id)))}catch{throw failure()}
  if(!d||d.id!==id||d.login!==`inattend_setup_${id}`||!/^0x[A-F0-9]{32}$/.test(d.sid)||!/^Ia![A-Za-z0-9_-]{32}9z$/.test(d.password)||typeof d.serverName!=='string'||!d.serverName||!/^0x[0-9a-f]+$/i.test(d.operatorSid||'')||JSON.stringify(d.target)!==JSON.stringify(targetOf(cfg)))throw failure();
  return d;
 }
 return Object.freeze({
  async prepare(cfg){
   if(busy||current)throw Object.assign(new Error('A temporary SQL setup login is already prepared.'),{status:409});
   busy=true;
   try{
    if(typeof store.check!=='function')throw failure();await store.check();
    const target=targetOf(cfg);let inspected;
    try{inspected=JSON.parse(await invoke('inspect',target))}catch{throw failure()}
    if(!inspected?.serverName||!/^0x[0-9a-f]+$/i.test(inspected.operatorSid||''))throw failure();
    const id=random(16).toString('hex'),d={id,target,login:`inattend_setup_${id}`,sid:`0x${random(16).toString('hex').toUpperCase()}`,password:`Ia!${random(24).toString('base64url')}9z`,serverName:inspected.serverName,operatorSid:inspected.operatorSid};
    await store.put(reference(id),JSON.stringify(d));
    try{if(await invoke('create',{...target,...d})!=='ok')throw failure()}
    catch{try{await invoke('remove',{...target,...d});await retireReceipt(reference(id))}catch{throw new Error('Temporary SQL login creation failed and cleanup could not be confirmed. Contact a SQL administrator before retrying.')}throw failure()}
    current=id;return {managedId:id,username:d.login};
   }finally{busy=false}
  },
  async resolve(id,cfg){const d=await get(id,cfg);if(cfg.authMode!=='sql'||cfg.username!==d.login||cfg.password)throw failure();return {...cfg,password:d.password}},
  async remove(id,cfg){const d=await get(id,cfg);if(await invoke('remove',{...d.target,...d})!=='removed')throw failure();await retireReceipt(reference(id));if(current===id)current=null;return {status:'removed'}},
  async recover(id){
   if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id))throw failure();
   let d;try{d=JSON.parse(await store.get(reference(id)))}catch{throw failure()}
   const verified=await get(id,d?.target||{});
   if(await invoke('remove',{...verified.target,...verified})!=='removed')throw failure();
   await retireReceipt(reference(id));if(current===id)current=null;return {status:'removed',username:verified.login};
  },
 });
}
