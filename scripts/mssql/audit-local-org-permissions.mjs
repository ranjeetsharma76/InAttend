// Local SQL Server metadata audit; no data or permissions are modified.
import {readFile} from 'node:fs/promises';
import {isAbsolute} from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildLocalPermissionSnapshot} from '../lib/mssql-target-permission-snapshot.mjs';
import {SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP} from '../../server/mssql-single-org-legacy-cleanup.js';
import {RUN_SCOPED_LEGACY_CLEANUP_PROCS} from '../generate-mssql-grants.mjs';

try{
 const [path,...extra]=process.argv.slice(2);if(!path||!isAbsolute(path)||extra.length)throw Error();
 const raw=await readFile(path,'utf8');if(raw.length>32768)throw Error();
 const config=JSON.parse(raw),sql=buildLocalPermissionSnapshot(config);
 const result=spawnSync('sqlcmd',['-S','lpc:(local)','-E','-d',config.database,'-b','-y','0','-w','65535'],{input:`${sql}\nGO\n`,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 if(result.status!==0||result.error)throw Error();
 const start=result.stdout.indexOf('{'),end=result.stdout.lastIndexOf('}');if(start<0||end<start)throw Error();
 const report=JSON.parse(result.stdout.slice(start,end+1));
 if(report.server_name!==config.serverName||report.database_name!==config.database||report.database_id!==config.databaseId||!Number.isSafeInteger(report.audit_update_triggers)||!Number.isSafeInteger(report.audit_delete_triggers)||!Array.isArray(report.identities)||report.identities.length!==config.principals.length||!Array.isArray(report.permissions)||!Array.isArray(report.impersonation))throw Error();
 for(const p of config.principals){
  const actor=report.identities.filter(x=>x.actor===p.name&&x.db_user===p.name),permissions=report.permissions.filter(x=>x.actor===p.name),impersonation=report.impersonation.filter(x=>x.actor===p.name);
  if(actor.length!==1||permissions.filter(x=>x.kind==='legacy').length!==SINGLE_ORG_UNSCOPED_LEGACY_CLEANUP.length||permissions.filter(x=>x.kind==='scoped').length!==RUN_SCOPED_LEGACY_CLEANUP_PROCS.length||permissions.filter(x=>x.kind==='object').length!==7||impersonation.length!==config.principals.length+1)throw Error();
 }
 console.log(JSON.stringify(report,null,2));
}catch{console.error('Local permission snapshot failed. No permissions were changed.');process.exitCode=1}
