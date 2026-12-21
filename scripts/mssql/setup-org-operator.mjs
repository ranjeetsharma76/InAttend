// Run as a separately governed Windows-integrated SQL Server authority.
import {readFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {spawn} from 'node:child_process';
import {buildOrgOperatorSetupSql} from '../lib/mssql-org-operator-setup.mjs';

const [path,mode,...extra]=process.argv.slice(2);
try{
 if(!path||!isAbsolute(path)||extra.length||(mode!==undefined&&mode!=='--apply'))throw Error();
 const input=await readFile(path,'utf8');if(input.length>65536)throw Error();
 const config=JSON.parse(input),endpoint=config?.endpoint;
 if(typeof endpoint!=='string'||!/^[-A-Za-z0-9_.\\]{1,128}(?:,\d{1,5})?$/.test(endpoint)||!config?.target)throw Error();
 const sql=buildOrgOperatorSetupSql(config.target);
 if(mode!=='--apply'){
  console.log(JSON.stringify({mode:'dry-run',server:config.target.serverName,database:config.target.database,databaseId:config.target.databaseId,operator:config.target.operatorLogin,statusSigner:config.target.statusSigner}));
 }else{
  await new Promise((resolve,reject)=>{
   const child=spawn('sqlcmd',['-S',endpoint,'-E','-d','master','-N','-b','-l','5'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
   let done=false;const timer=setTimeout(()=>{child.kill();finish(false)},60000);timer.unref();
   const finish=ok=>{if(done)return;done=true;clearTimeout(timer);ok?resolve():reject(Error())};
   child.stdout.resume();child.stderr.resume();child.on('error',()=>finish(false));child.stdin.on('error',()=>finish(false));child.on('close',code=>finish(code===0));child.stdin.end(`${sql}\nGO\n`);
  });
  console.log(JSON.stringify({configured:true,operator:config.target.operatorLogin,statusSigner:config.target.statusSigner}));
 }
}catch{console.error('Organization operator setup failed.');process.exitCode=1}
