import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync,mkdtempSync,rmSync,mkdirSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

const windows={skip:process.platform!=='win32'}
function ps(...args){
  const p=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass',...args],{encoding:'utf8',windowsHide:true,timeout:20000})
  if(p.error)throw p.error
  return {code:p.status,text:p.stdout+p.stderr}
}

test('production recovery refuses demo workflows before opening SQL',windows,()=>{
  for(const [script,flag] of [['test-recovery','-QuarterDemo'],['test-recovery','-CheckDemoPayroll'],['test-recovery','-Rehearse115'],['test-agent-backup','-CheckDemoPayroll']]){
    const r=ps('-File','scripts/mssql/'+script+'.ps1','-Database','InAttendProduction',flag)
    assert.notEqual(r.code,0)
    assert.match(r.text,/demo fixtures/i)
    assert.doesNotMatch(r.text,/Recovery target/)
  }
})

test('production and demo backup names cannot be crossed',windows,()=>{
  for(const db of ['InAttend','InAttendProduction']){
    const wrong=db==='InAttend'?'InAttendProduction':'InAttend'
    const result=ps('-File','scripts/mssql/test-recovery.ps1','-Database',db,'-BackupName',wrong+'_inattend_managed_20261010_100000_'+'a'.repeat(32)+'.bak')
    assert.notEqual(result.code,0)
    assert.match(result.text,/Expected a managed/)
  }
})

test('Windows deployment and recovery scripts parse without executing them',windows,()=>{
  const paths=['mssql/production-backups','mssql/test-recovery','mssql/configure-retention','mssql/test-agent-backup','windows/monitor','windows/update-service','windows/start-setup','windows/test-service-identity','windows/build-installer','windows/managed-sql-setup-login']
  for(const path of paths)assert.ok(readFileSync('scripts/'+path+'.ps1','utf8').length)
  const check=ps('-Command',"$ErrorActionPreference='Stop';foreach($f in @("+paths.map(p=>"'scripts/"+p+".ps1'").join(',')+")){[void][scriptblock]::Create((Get-Content $f -Raw))}")
  assert.equal(check.code,0,check.text)
})

test('Windows installer compiles, checks its payload and refuses an existing folder',windows,()=>{
 const dir=mkdtempSync(join(tmpdir(),'inattend-installer-'));
 try{
  const payload=join(dir,'payload'),zip=join(dir,'payload.zip'),out=join(dir,'installer.exe');
  mkdirSync(join(payload,'runtime'),{recursive:true});mkdirSync(join(payload,'dist'));
  for(const name of ['runtime/node.exe','dist/index.html','InAttend.exe'])writeFileSync(join(payload,name),'fixture');
  const pack=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"Add-Type -AssemblyName System.IO.Compression.FileSystem;[IO.Compression.ZipFile]::CreateFromDirectory($env:INATTEND_TEST_PAYLOAD,$env:INATTEND_TEST_ZIP)"],{env:{...process.env,INATTEND_TEST_PAYLOAD:payload,INATTEND_TEST_ZIP:zip},encoding:'utf8',windowsHide:true,timeout:20000});assert.equal(pack.status,0,pack.stdout+pack.stderr);
  const compiler=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  const launcher=spawnSync(compiler,['/nologo','/target:winexe','/platform:x64','/reference:System.Windows.Forms.dll',`/out:${join(dir,'launcher.exe')}`,join(process.cwd(),'scripts','windows','InAttendLauncher.cs')],{encoding:'utf8',windowsHide:true,timeout:20000});assert.equal(launcher.status,0,launcher.stdout+launcher.stderr);
  const result=spawnSync(compiler,['/nologo','/target:winexe','/platform:x64','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll','/reference:Microsoft.CSharp.dll',`/resource:${zip},payload.zip`,`/out:${out}`,join(process.cwd(),'scripts','windows','InAttendInstaller.cs')],{encoding:'utf8',windowsHide:true,timeout:20000});assert.equal(result.status,0,result.stdout+result.stderr);
  assert.equal(spawnSync(out,['--verify-payload'],{windowsHide:true,timeout:5000}).status,0);
  assert.equal(spawnSync(out,['--extract-only',payload],{windowsHide:true,timeout:5000}).status,2);
 }finally{rmSync(dir,{recursive:true,force:true})}
})

test('disposable recovery service host compiles and rejects missing arguments',windows,()=>{
 const dir=mkdtempSync(join(tmpdir(),'inattend-service-host-'));
 try{
  const compiler=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),out=join(dir,'fixture.exe');
  const result=spawnSync(compiler,['/nologo','/target:exe','/reference:System.ServiceProcess.dll',`/out:${out}`,join(process.cwd(),'tests','fixtures','RecoveryServiceHost.cs')],{encoding:'utf8',windowsHide:true,timeout:20000});
  assert.equal(result.status,0,result.stdout+result.stderr);
  const run=spawnSync(out,[],{encoding:'utf8',windowsHide:true,timeout:5000});assert.equal(run.status,2);
 }finally{rmSync(dir,{recursive:true,force:true})}
})
