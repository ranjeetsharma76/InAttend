// Owned disposable database and files only. No configured application DB is read.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {lstat,readdir,readFile,unlink,utimes,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {newFixtureNames} from './lib/mssql-p0-harness.mjs';
import {createLocalP0Adapter} from './lib/mssql-p0-local-adapter.mjs';
import {runP0Attempt} from './lib/mssql-p0-attempt.mjs';

const [server,scratch]=process.argv.slice(2);
if(!server||!scratch)throw new Error('Verified local server and owned scratch directory required.');
const directory=resolve(scratch),names=newFixtureNames(),intentPath=join(directory,`${names.database}.intent.json`);
const adapter=createLocalP0Adapter({scratch:{directory,sentinel:join(directory,'sentinel.txt')}});
const prefix=`${names.database}_inattend_managed_`;
const pattern=new RegExp(`^${prefix}[0-9]{8}_[0-9]{6}_[a-f0-9]{32}\\.bak$`);
const owned=async()=> (await readdir(directory)).filter(name=>pattern.test(name));
const removeOwned=async name=>{
 if(!pattern.test(name))throw new Error('Unexpected backup name; cleanup stopped.');
 const path=resolve(directory,name),info=await lstat(path);
 if(path!==join(directory,name)||!info.isFile()||info.isSymbolicLink())throw new Error('Ambiguous backup ownership; cleanup stopped.');
 await unlink(path);
};
const result=await runP0Attempt({names,server,intentPath,minFreeBytes:192*1024*1024,adapter,exercise:async()=>{
 const marker=`${prefix}20000101_000000_${randomBytes(16).toString('hex')}.bak`;
 if((await owned()).length)throw new Error('Backup fixture filename collision; no files modified.');
 try{
  await writeFile(join(directory,marker),'owned synthetic pre-existing backup marker',{flag:'wx'});
  await utimes(join(directory,marker),new Date('2000-01-01T00:00:00Z'),new Date('2000-01-01T00:00:00Z'));
  for(let i=0;i<2;i++){
   const run=spawnSync('powershell',['-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/mssql/backup-database.ps1','-Server',server,'-Database',names.database,'-BackupDir',directory],{encoding:'utf8',windowsHide:true,timeout:120000});
   if(run.status!==0||!String(run.stdout).includes('Backup completed and verified.'))throw new Error(`Disposable backup run ${i+1} failed; output suppressed.`);
  }
  const files=await owned();
  assert.equal(files.length,3);assert.ok(files.includes(marker));
  assert.equal(new Set(files).size,3);
  assert.equal(await readFile(join(directory,marker),'utf8'),'owned synthetic pre-existing backup marker');
  assert.match(await readFile('scripts/mssql/backup-database.ps1','utf8'),/WITH NOINIT, CHECKSUM/);
  return {backupRuns:2,uniqueManagedNames:true,noInitConfigured:true,existingBackupNotPrunedOrModified:true,restoreVerifyOnlyPassed:2};
 }finally{for(const name of await owned())await removeOwned(name)}
}});
await unlink(intentPath);console.log(JSON.stringify(result));
