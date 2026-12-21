// Privileged, explicitly invoked operator tool. No secrets in config or arguments.
import {readFile,open} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import mssql from 'mssql';
import {translateSqlForProvider} from '../../server/db-dialect.js';
import {createWindowsOrgSecretStore} from '../../server/modules/integrations/windowsOrgSecretStore.js';
import {createOrgAdminLoginDeployment} from '../../server/modules/integrations/orgAdminLoginDeployment.js';

const failed=()=>new Error('Organization deployment configuration or operation failed.');
const lower=x=>typeof x==='string'?x.toLowerCase():'';
const [configPath,...extra]=process.argv.slice(2);
let operatorPool,authorityPool;
try{
 if(!configPath||extra.length||!isAbsolute(configPath))throw failed();
 const raw=await readFile(configPath,'utf8');if(raw.length>65536)throw failed();
 const {target,operator,authority,secretDirectory,intentDirectory,request}=JSON.parse(raw);
 if(!target||!operator||!authority||!request||!isAbsolute(secretDirectory||'')||!isAbsolute(intentDirectory||'')||secretDirectory.startsWith('\\\\')||intentDirectory.startsWith('\\\\'))throw failed();
 for(const c of [operator,authority])if(typeof c.user!=='string'||!c.user||typeof c.server!=='string'||!c.server||Object.hasOwn(c,'password')||Object.hasOwn(c,'authentication')||Object.hasOwn(c,'connectionString')||c.options?.encrypt!==true||c.options?.trustServerCertificate!==false)throw failed();
 if(lower(operator.user)!==lower(target.operatorLogin)||lower(operator.database)!==lower(target.database)||lower(authority.database)!=='master'||!authority.user||lower(authority.user)===lower(operator.user)||lower(authority.user)!==lower(target.authorityLogin)||lower(operator.server)!==lower(authority.server)||(operator.port||1433)!==(authority.port||1433)||(operator.options?.instanceName||'')!==(authority.options?.instanceName||''))throw failed();
 let input='';for await(const chunk of process.stdin){input+=chunk;if(input.length>8192)throw failed()}
 const passwords=JSON.parse(input);input='';
 if(typeof passwords.operatorPassword!=='string'||!passwords.operatorPassword||typeof passwords.authorityPassword!=='string'||!passwords.authorityPassword||passwords.operatorPassword===passwords.authorityPassword)throw failed();
 operatorPool=await new mssql.ConnectionPool({...operator,password:passwords.operatorPassword,pool:{min:0,max:1}}).connect();
 authorityPool=await new mssql.ConnectionPool({...authority,password:passwords.authorityPassword,pool:{min:0,max:1}}).connect();
 passwords.operatorPassword='';passwords.authorityPassword='';
 const execute=async(connection,sql,args=[])=>{const req=connection.request();args.forEach((v,i)=>req.input(`p${i}`,v));return (await req.query(translateSqlForProvider('mssql',sql))).recordset||[]};
 const transaction=async fn=>{const tx=new mssql.Transaction(operatorPool);await tx.begin();try{const result=await fn((sql,args)=>execute(tx,sql,args));await tx.commit();return result}catch(e){try{await tx.rollback()}catch{}throw e}};
 const grantStatusVisibility=async intent=>{
  if(!/^inattend_org_[a-f0-9]{32}$/.test(intent.principal)||!/^[a-f0-9]{32}$/.test(intent.sid)||!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(target.statusSigner||''))throw failed();
  const rows=await execute(authorityPool,"SELECT CONVERT(nvarchar(128),SERVERPROPERTY('ServerName')) server_name,DB_ID(?) database_id,ORIGINAL_LOGIN() login_name,HAS_PERMS_BY_NAME(NULL,NULL,N'CONTROL SERVER') control_server,CONVERT(varchar(170),SUSER_SID(?),2) principal_sid,CONVERT(varchar(170),SUSER_SID(?),2) signer_sid,(SELECT CONVERT(varchar(128),thumbprint,2) FROM sys.certificates WHERE name=?) signer_thumb",[target.database,intent.principal,target.statusSigner,target.statusSigner]);
  const r=rows[0];if(rows.length!==1||lower(r.server_name)!==lower(target.serverName)||Number(r.database_id)!==target.databaseId||lower(r.login_name)!==lower(target.authorityLogin)||Number(r.control_server)!==1||lower(r.principal_sid)!==intent.sid||lower(r.signer_sid)!==lower(target.statusSignerSid)||lower(r.signer_thumb)!==lower(target.signerThumbprint))throw failed();
  await execute(authorityPool,`GRANT VIEW DEFINITION ON LOGIN::[${intent.principal}] TO [${target.statusSigner}]`);
 };
 const recordIntent=async intent=>{const handle=await open(join(intentDirectory,`${intent.principal}.json`),'wx',0o600);try{await handle.writeFile(JSON.stringify(intent));await handle.sync()}finally{await handle.close()}};
 const deploy=createOrgAdminLoginDeployment({target,transaction,secretStore:createWindowsOrgSecretStore({directory:secretDirectory}),recordIntent,grantStatusVisibility});
 const result=await deploy(request);
 console.log(JSON.stringify(result));
}catch(error){
 // SQL driver errors and credentials are deliberately not printed.
 console.error(JSON.stringify({error:'Organization deployment failed.',phase:error?.phase||'configuration',...(Number.isSafeInteger(error?.sqlNumber)?{sqlNumber:error.sqlNumber}:{}),...(error?.intent?{intent:error.intent}: {})}));
 process.exitCode=1;
}finally{
 if(authorityPool)await authorityPool.close().catch(()=>{});
 if(operatorPool)await operatorPool.close().catch(()=>{});
}
