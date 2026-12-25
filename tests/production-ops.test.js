import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {readFileSync,mkdtempSync,rmSync,mkdirSync,writeFileSync,existsSync,copyFileSync,linkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'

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
  for(const name of ['runtime/node.exe','dist/index.html','InAttend.exe','UninstallInAttend.exe'])writeFileSync(join(payload,name),'fixture');
  const pack=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',"Add-Type -AssemblyName System.IO.Compression.FileSystem;[IO.Compression.ZipFile]::CreateFromDirectory($env:INATTEND_TEST_PAYLOAD,$env:INATTEND_TEST_ZIP)"],{env:{...process.env,INATTEND_TEST_PAYLOAD:payload,INATTEND_TEST_ZIP:zip},encoding:'utf8',windowsHide:true,timeout:20000});assert.equal(pack.status,0,pack.stdout+pack.stderr);
  const compiler=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  const icon=join(process.cwd(),'public','favicon.ico');
  const launcher=spawnSync(compiler,['/nologo','/target:winexe','/platform:x64','/reference:System.Windows.Forms.dll',`/win32icon:${icon}`,`/out:${join(dir,'launcher.exe')}`,join(process.cwd(),'scripts','windows','InAttendLauncher.cs')],{encoding:'utf8',windowsHide:true,timeout:20000});assert.equal(launcher.status,0,launcher.stdout+launcher.stderr);
  const result=spawnSync(compiler,['/nologo','/target:winexe','/platform:x64','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll','/reference:Microsoft.CSharp.dll',`/win32icon:${icon}`,`/resource:${zip},payload.zip`,`/out:${out}`,join(process.cwd(),'scripts','windows','InAttendInstaller.cs')],{encoding:'utf8',windowsHide:true,timeout:20000});assert.equal(result.status,0,result.stdout+result.stderr);
  assert.equal(spawnSync(out,['--verify-payload'],{windowsHide:true,timeout:5000}).status,0);
  assert.equal(spawnSync(out,['--extract-only',payload],{windowsHide:true,timeout:5000}).status,2);
 }finally{rmSync(dir,{recursive:true,force:true})}
})

test('uninstaller removes only manifest files and protects configuration and unrelated data',windows,()=>{
 const dir=mkdtempSync(join(tmpdir(),'inattend-uninstall-'));
 try{
  const compiler=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),fixture=join(dir,'fixture.exe');
  const compile=spawnSync(compiler,['/nologo','/target:exe','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll','/reference:Microsoft.CSharp.dll','/main:UninstallerFixture',`/out:${fixture}`,join(process.cwd(),'scripts/windows/InAttendInstaller.cs'),join(process.cwd(),'scripts/windows/InAttendUninstaller.cs'),join(process.cwd(),'tests/fixtures/UninstallerFixture.cs')],{encoding:'utf8',windowsHide:true,timeout:20000});assert.equal(compile.status,0,compile.stdout+compile.stderr);
  const root=join(dir,'installed');mkdirSync(join(root,'dist'),{recursive:true});mkdirSync(join(root,'runtime'));mkdirSync(join(root,'.data','secrets'),{recursive:true});
  writeFileSync(join(root,'.inattend-installation'),'InAttend installation v1');writeFileSync(join(root,'dist','index.html'),'application');writeFileSync(join(root,'runtime','node.exe'),'application');
  for(const [name,value] of [['.env.mssql','config'],['.data/secrets/secret.dpapi','credential'],['notes.txt','user file']])writeFileSync(join(root,name),value);
  const run=mode=>spawnSync(fixture,[mode,root],{windowsHide:true,timeout:10000}).status;
  assert.equal(run('ownership'),0);
  assert.equal(run('registration'),0);
  assert.equal(run('traversal'),1);assert.equal(run('protected'),1);assert.equal(existsSync(join(root,'dist','index.html')),true);
  assert.equal(run('valid'),0);assert.equal(existsSync(join(root,'dist','index.html')),false);assert.equal(existsSync(join(root,'runtime','node.exe')),false);
  assert.equal(readFileSync(join(root,'.env.mssql'),'utf8'),'config');assert.equal(readFileSync(join(root,'.data','secrets','secret.dpapi'),'utf8'),'credential');assert.equal(readFileSync(join(root,'notes.txt'),'utf8'),'user file');
  rmSync(join(root,'.inattend-installation'));assert.equal(run('valid'),1);
 }finally{rmSync(dir,{recursive:true,force:true})}
})

test('launcher recognizes the actual installed runtime and waits for SQL setup readiness',windows,async()=>{
 const dir=mkdtempSync(join(tmpdir(),'inattend-launcher-test-'));let server;
 try{
  const compiler=join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),fixture=join(dir,'fixture.exe'),runtime=join(dir,'runtime','node.exe');
  mkdirSync(join(dir,'runtime'));
  try{linkSync(process.execPath,runtime)}catch{copyFileSync(process.execPath,runtime)}
  const compile=spawnSync(compiler,['/nologo','/target:exe','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll','/reference:Microsoft.CSharp.dll','/main:LauncherFixture',`/out:${fixture}`,join(process.cwd(),'scripts/windows/InAttendLauncher.cs'),join(process.cwd(),'scripts/windows/InAttendInstaller.cs'),join(process.cwd(),'tests/fixtures/LauncherFixture.cs')],{encoding:'utf8',windowsHide:true,timeout:20000});assert.equal(compile.status,0,compile.stdout+compile.stderr);
  assert.equal(spawnSync(fixture,['readiness'],{windowsHide:true,timeout:10000}).status,0);
  const code=`require('node:http').createServer((req,res)=>{res.setHeader('content-type','application/json');res.end('{"ok":true}')}).listen(0,'127.0.0.1',function(){console.log(this.address().port)})`;
  server=spawn(runtime,['-e',code],{stdio:['ignore','pipe','pipe'],windowsHide:true});
  const [chunk]=await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw new Error('Fixture server exited before listening')})]),port=Number(String(chunk).trim());assert.ok(port>0);
  const own=spawnSync(fixture,['listener',dir,String(port)],{encoding:'utf8',windowsHide:true,timeout:10000});assert.equal(own.status,0,own.stderr);assert.match(own.stdout,/Own\s+True/);
  const other=spawnSync(fixture,['listener',join(dir,'elsewhere'),String(port)],{encoding:'utf8',windowsHide:true,timeout:10000});assert.equal(other.status,0,other.stderr);assert.match(other.stdout,/Other\s+True/);
 }finally{if(server&&server.exitCode===null){const stopped=once(server,'exit');server.kill();await stopped.catch(()=>{})}rmSync(dir,{recursive:true,force:true})}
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
